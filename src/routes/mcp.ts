import { createFileRoute } from "@tanstack/react-router";
import { authorizeApi } from "@/utils/api-auth.server";
import { handleMcp } from "@/utils/mcp.server";

/** The MCP server for agents. The token decides which tools it offers. */
async function serve({ request }: { request: Request }) {
  const caller = await authorizeApi(request, "read");
  if (caller instanceof Response) return caller;
  return handleMcp(request, caller);
}

export const Route = createFileRoute("/mcp")({
  server: { handlers: { GET: serve, POST: serve, DELETE: serve } },
});
