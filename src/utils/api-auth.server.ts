// Server-only: who is calling the public API or the MCP server, and what they may do.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { RateLimiter } from "@/lib/rateLimit";
import { allowsAccess, isExpired, type TokenAccess } from "@/lib/tokenAccess";
import { hashToken } from "./api-tokens.server";

export const CALLS_PER_MINUTE = 300;
const limiter = new RateLimiter(CALLS_PER_MINUTE, 60_000);

export interface ApiCaller {
  userId: string;
  tokenId: string;
  tokenName: string;
  access: TokenAccess;
}

function refuse(status: number, error: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", ...headers },
  });
}

/** The caller behind the request's bearer token, or the response that turns it away. */
export async function authorizeApi(
  request: Request,
  needed: TokenAccess,
): Promise<ApiCaller | Response> {
  const unauthorized = () => refuse(401, "Unauthorized", { "WWW-Authenticate": "Bearer" });
  const header = request.headers.get("authorization");
  const raw = header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!raw) return unauthorized();
  const { data, error } = await supabaseAdmin
    .from("api_tokens")
    .select("id, name, user_id, access, expires_at, revoked_at")
    .eq("token_hash", hashToken(raw))
    .maybeSingle();
  if (error || !data || data.revoked_at || isExpired(data.expires_at)) return unauthorized();

  const wait = limiter.hit(data.id);
  if (wait > 0) return refuse(429, "Too many requests", { "Retry-After": String(wait) });
  if (!allowsAccess(data.access, needed)) {
    return refuse(403, `This token has "${data.access}" access; this call needs "${needed}"`);
  }
  // Not awaited, but it needs a handler: a query builder only runs once it is subscribed to.
  void supabaseAdmin
    .from("api_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id)
    .then(() => undefined);
  return {
    userId: data.user_id,
    tokenId: data.id,
    tokenName: data.name,
    access: data.access as TokenAccess,
  };
}
