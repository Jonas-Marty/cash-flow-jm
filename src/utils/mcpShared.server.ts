// Server-only: what the tool files of the MCP server have in common.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Change } from "@/lib/ai/chatActions";
import { log } from "@/lib/logger";
import type { TokenAccess } from "@/lib/tokenAccess";
import type { ApiCaller } from "./api-auth.server";

/** A message for the agent: it can correct its call and try again. */
export class ToolError extends Error {}

export type Args = Record<string, unknown>;

/** Who a tool runs for: an API token, or the chat in the app (no token). */
export type ToolCaller = Omit<ApiCaller, "tokenId"> & { tokenId: string | null };

/** A change that is checked and described but not carried out yet. */
export interface PlannedChange extends Change {
  table: string;
  rowIds: string[];
  apply: () => Promise<Record<string, unknown> | void>;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  needs: TokenAccess;
  properties: Record<string, unknown>;
  required?: string[];
  /** Can change or remove something that exists. Agents ask the user before they call it. */
  risky?: boolean;
  /** Changes and deletions: what would happen, without doing it. `run` carries it out. */
  plan?: (args: Args, caller: ToolCaller) => Promise<PlannedChange>;
  run: (args: Args, caller: ToolCaller) => Promise<unknown>;
}

export const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function must<R extends { data: unknown; error: { message: string } | null }>(
  result: R,
): NonNullable<R["data"]> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<R["data"]>;
}

export async function ownAccounts(userId: string) {
  return must(
    await supabaseAdmin
      .from("accounts")
      .select("id, name, type, archived, currency_code")
      .eq("user_id", userId)
      .order("name"),
  );
}

export async function ownCategories(userId: string) {
  return must(
    await supabaseAdmin
      .from("categories")
      .select("id, name, archived, is_scope, closed_at")
      .eq("user_id", userId)
      .order("name"),
  );
}

/** Names of the user's accounts and categories by id. */
export async function ownNames(userId: string) {
  const [accounts, categories] = await Promise.all([ownAccounts(userId), ownCategories(userId)]);
  return new Map([...accounts, ...categories].map((r) => [r.id, r.name]));
}

/** Exact name or id only: a wrong guess here would book on the wrong account. */
export function pick<T extends { id: string; name: string }>(
  rows: T[],
  wanted: string,
  what: string,
): T {
  const q = wanted.toLowerCase();
  const hits = rows.filter((r) => r.id === q || r.name.toLowerCase() === q);
  if (hits.length === 1) return hits[0];
  const names = (hits.length ? hits.map((r) => `${r.name} (${r.id})`) : rows.map((r) => r.name))
    .slice(0, 100)
    .join(", ");
  throw new ToolError(
    hits.length
      ? `Several are called "${wanted}". Use the id: ${names}`
      : `No ${what} is called "${wanted}". Available: ${names}`,
  );
}

export const UUID = {
  type: "string",
  pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
};
export const DATE = {
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description: "YYYY-MM-DD",
};

export const ENTRY_PROPERTIES = {
  type: { type: "string", enum: ["expense", "income", "transfer"] },
  amount: { type: "number", exclusiveMinimum: 0, description: "In the account's currency." },
  date: DATE,
  account: {
    type: "string",
    description: "Name or id of the account that pays, or that receives an income.",
  },
  to_account: {
    type: "string",
    description: "Transfers only: name or id of the receiving account.",
  },
  received_amount: {
    type: "number",
    exclusiveMinimum: 0,
    description: "Transfers between two currencies only: what arrives, in that account's currency.",
  },
  category: { type: "string", description: "Name or id. Not for transfers." },
  description: {
    type: "string",
    maxLength: 500,
    description: "Short, worded like the user's earlier entries.",
  },
  note: { type: "string", maxLength: 2000 },
  reimbursable: {
    type: "boolean",
    description: "Expenses only: others will pay some or all of it back to the user.",
  },
  person: {
    type: "string",
    maxLength: 200,
    description: "With reimbursable: who will pay it back.",
  },
  repays: {
    ...UUID,
    description:
      "Incomes only: id of the expense this money pays back, booked or still in Pending. Links the two. One income per person who paid, with the name in the description. Leave category out to use the expense's own, so that its budget carries only the user's share.",
  },
  allow_duplicate: {
    type: "boolean",
    description: "Set only after the user confirmed that a matching entry is a different one.",
  },
};
export const ENTRY_REQUIRED = ["type", "amount", "date", "account", "description"];

/** Lets the user see in the audit log which token, or the chat, added a row. */
export async function recordWrite(
  caller: ToolCaller,
  tool: string,
  table: string,
  rowId: string,
  extra: Record<string, string> = {},
) {
  const { error } = await supabaseAdmin.from("audit_logs").insert({
    user_id: caller.userId,
    action: "custom",
    table_name: table,
    row_id: rowId,
    metadata: {
      source: caller.tokenId ? "mcp" : "chat",
      tool,
      token_id: caller.tokenId,
      token_name: caller.tokenName,
      ...extra,
    },
  });
  if (error) log.error({ event: "mcp.audit_failed", err: error.message, userId: caller.userId });
}
