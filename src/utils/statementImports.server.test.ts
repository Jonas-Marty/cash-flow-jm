import { beforeEach, describe, expect, it, vi } from "vitest";

/** Enough of the database client for this module: rows in memory, filters by equality. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, clock: 0 }));

vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let patch: Row | null = null;
    let added: Row | null = null;
    const run = () => {
      const rows = (db.rows[table] ??= []);
      if (added) {
        rows.push(added);
        return [added];
      }
      const hit = rows.filter((r) => filters.every(([k, v]) => r[k] === v));
      if (patch) for (const r of hit) Object.assign(r, patch, { updated_at: `t${++db.clock}` });
      return hit;
    };
    const q = {
      select: () => q,
      order: () => q,
      limit: () => q,
      eq: (k: string, v: unknown) => (filters.push([k, v]), q),
      update: (p: Row) => ((patch = p), q),
      insert: (r: Row) => {
        added = {
          id: `id${++db.clock}`,
          updated_at: new Date().toISOString(),
          error_message: null,
          match_window_days: 3,
          ...r,
        };
        return q;
      },
      single: async () => ({ data: { ...run()[0] }, error: null }),
      maybeSingle: async () => {
        const row = run()[0];
        return { data: row ? { ...row } : null, error: null };
      },
      then: (ok: (v: unknown) => unknown) =>
        Promise.resolve({ data: run().map((r) => ({ ...r })), error: null }).then(ok),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});

const nextcloud = vi.hoisted(() => ({ connected: true, download: vi.fn(), byId: vi.fn() }));
vi.mock("./nextcloud.server", () => ({
  trimBaseUrl: (u: string) => u,
  getConnection: async () =>
    nextcloud.connected ? { base_url: "https://cloud.example.com", access_token: "t" } : null,
  downloadFile: nextcloud.download,
  filesById: nextcloud.byId,
}));
const extract = vi.hoisted(() => vi.fn());
vi.mock("./statements.detail.server", () => ({ runStatementExtraction: extract }));
const classify = vi.hoisted(() => vi.fn());
vi.mock("./statements.classify.server", () => ({ classifyOpenStatementLines: classify }));

import {
  queueStatementImport,
  rememberNumbers,
  retryQueuedImport,
} from "./statementImports.server";

const req = {
  account_id: "visa",
  path: "/Archiv/Visa August.pdf",
  file_id: "42",
  external_id: "42",
  name: null,
};
const imports = () => db.rows.statement_imports ?? [];

beforeEach(() => {
  db.rows = {};
  nextcloud.connected = true;
  nextcloud.download.mockReset().mockResolvedValue({
    name: "Visa August.pdf",
    mime: "application/pdf",
    bytes: new Uint8Array([1]),
  });
  nextcloud.byId
    .mockReset()
    .mockResolvedValue([{ path: "/Archiv/Visa August.pdf", is_dir: false }]);
  extract.mockReset().mockResolvedValue({ import_id: "x" });
  classify.mockReset();
});

describe("queueStatementImport", () => {
  it("answers before the file is read, then reads it into the same import", async () => {
    const res = await queueStatementImport("me", req);
    expect(res).toMatchObject({ deduplicated: false, import: { status: "processing" } });
    await vi.waitFor(() => expect(classify).toHaveBeenCalled());
    expect(extract.mock.calls[0][2]).toMatchObject({
      import_id: res.import.id,
      account_id: "visa",
      external_url: "https://cloud.example.com/f/42",
    });
    // Without a session the helper has to limit itself to this user.
    expect(classify.mock.calls[0].slice(1)).toEqual(["me", res.import.id, true]);
  });

  it("reads the file where the connected user has it, not at the sender's path", async () => {
    nextcloud.byId.mockResolvedValue([{ path: "/Shared/Bank/Visa August.pdf", is_dir: false }]);
    await queueStatementImport("me", req);
    await vi.waitFor(() => expect(extract).toHaveBeenCalled());
    expect(nextcloud.byId).toHaveBeenCalledWith("me", ["42"]);
    expect(nextcloud.download).toHaveBeenCalledWith("me", "/Shared/Bank/Visa August.pdf");
  });

  it("never reads whatever else is at the path when the user can't see the file", async () => {
    nextcloud.byId.mockResolvedValue([]);
    await queueStatementImport("me", req);
    await vi.waitFor(() => expect(imports()[0].status).toBe("failed"));
    expect(imports()[0].error_message).toMatch(/can't see this file/);
    expect(nextcloud.download).not.toHaveBeenCalled();
  });

  it("uses the path when the sender knows no file id", async () => {
    await queueStatementImport("me", { ...req, file_id: null, external_id: "path:x" });
    await vi.waitFor(() => expect(extract).toHaveBeenCalled());
    expect(nextcloud.byId).not.toHaveBeenCalled();
    expect(nextcloud.download).toHaveBeenCalledWith("me", req.path);
  });

  it("imports a file once", async () => {
    const first = await queueStatementImport("me", req);
    const again = await queueStatementImport("me", req);
    expect(again).toMatchObject({ deduplicated: true, import: { id: first.import.id } });
    expect(imports()).toHaveLength(1);
  });

  it("finds a file that was imported by hand", async () => {
    db.rows.statement_imports = [
      {
        id: "manual",
        user_id: "me",
        status: "matched",
        external_id: null,
        external_url: "https://cloud.example.com/f/42",
      },
    ];
    expect((await queueStatementImport("me", req)).import.id).toBe("manual");
    expect(extract).not.toHaveBeenCalled();
  });

  it("does not find another user's import", async () => {
    await queueStatementImport("someone", req);
    expect((await queueStatementImport("me", req)).deduplicated).toBe(false);
  });

  it("stores why reading failed, and reads it again on request", async () => {
    extract.mockRejectedValueOnce(new Error("No text layer"));
    const { import: imp } = await queueStatementImport("me", req);
    await vi.waitFor(() => expect(imports()[0].status).toBe("failed"));
    expect(imports()[0].error_message).toBe("No text layer");

    expect(await retryQueuedImport("someone", imp.id)).toBe(false);
    expect(await retryQueuedImport("me", imp.id)).toBe(true);
    expect(imports()[0]).toMatchObject({ status: "processing", error_message: null });
    await vi.waitFor(() => expect(extract).toHaveBeenCalledTimes(2));
  });

  it("refuses when Nextcloud is not connected, without leaving an import behind", async () => {
    nextcloud.connected = false;
    await expect(queueStatementImport("me", req)).rejects.toMatchObject({ status: 409 });
    expect(imports()).toHaveLength(0);
  });
});

it("rememberNumbers changes only this user's accounts", async () => {
  const account = (id: string, user_id: string, statement_numbers: string[]) => ({
    id,
    user_id,
    currency_code: "CHF",
    archived: false,
    statement_numbers,
  });
  db.rows.accounts = [
    account("visa", "me", []),
    account("old", "me", ["XXXX 1234"]),
    account("theirs", "someone", ["XXXX 1234"]),
  ];
  await rememberNumbers("me", "visa", ["1234 56XX XXXX 1234"]);
  expect(db.rows.accounts.map((a) => a.statement_numbers)).toEqual([
    ["1234 56XX XXXX 1234"],
    [],
    ["XXXX 1234"],
  ]);
});
