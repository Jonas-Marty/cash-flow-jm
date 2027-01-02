import { beforeAll, describe, expect, it, vi } from "vitest";

import { dicts } from "@/i18n";
import type { McpTool } from "./mcpShared.server";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

let tools: McpTool[];
beforeAll(async () => {
  tools = (await import("./mcp.server")).MCP_TOOLS;
});

describe("tools that change or delete", () => {
  it("are marked, tell the agent to ask, and need more than reading", () => {
    const changing = tools.filter((t) => t.plan);
    expect(changing.length).toBeGreaterThan(5);
    for (const t of changing) {
      expect(t.risky, t.name).toBe(true);
      expect(t.needs, t.name).not.toBe("read");
      expect(t.description, t.name).toMatch(/clear yes|Ask first|user told you/);
    }
  });

  it("need the highest level once they touch what is booked", () => {
    const lower = tools.filter((t) => t.plan && t.needs !== "full").map((t) => t.name);
    expect(lower).toEqual([
      "update_pending",
      "reject_pending",
      "confirm_pending",
      "book_due_payment",
      "skip_due_payments",
      "book_statement_lines",
      "decide_statement_lines",
      "record_balance",
    ]);
  });

  it("have a title for the card in the chat", () => {
    for (const t of tools.filter((x) => x.plan)) {
      for (const lang of ["de", "en"] as const) {
        const key = `ai.card.tool.${t.name}`;
        expect(dicts[lang][key], key).toBeTruthy();
      }
    }
  });
});
