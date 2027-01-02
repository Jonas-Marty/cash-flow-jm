// Server-only: statement imports started by an API client. The client gets its answer at
// once and the file is read afterwards, because reading a statement can take minutes.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { learnNumbers, type NumberedAccount } from "@/lib/accountNumbers";
import { log } from "@/lib/logger";
import { fileLink } from "@/lib/nextcloudDav";
import { isReconnectError } from "@/lib/nextcloudAuth";
import { importState } from "@/lib/statementImportState";
import { normalizeStatementName } from "@/lib/statementName";
import { downloadFile, filesById, getConnection, trimBaseUrl } from "./nextcloud.server";
import { suggestStatementRepayments } from "./repaymentSuggest.server";
import { classifyOpenStatementLines } from "./statements.classify.server";
import { runStatementExtraction } from "./statements.detail.server";

const COLS =
  "id, account_id, name, file_name, status, error_message, updated_at, external_id, external_path, external_url, match_window_days";

export interface QueuedImport {
  id: string;
  account_id: string;
  name: string | null;
  file_name: string;
  status: string;
  error_message: string | null;
  updated_at: string;
  external_id: string | null;
  external_path: string | null;
  external_url: string | null;
  match_window_days: number;
}

export interface ImportRequest {
  account_id: string;
  path: string;
  file_id: string | null;
  external_id: string;
  name: string | null;
}

export class ImportRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function loadNumberedAccounts(userId: string): Promise<NumberedAccount[]> {
  const { data, error } = await supabaseAdmin
    .from("accounts")
    .select("id, currency_code, archived, statement_numbers")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Remember the numbers a statement printed for the account the user chose. */
export async function rememberNumbers(
  userId: string,
  accountId: string,
  numbers: string[],
): Promise<void> {
  for (const change of learnNumbers(await loadNumberedAccounts(userId), accountId, numbers)) {
    const { error } = await supabaseAdmin
      .from("accounts")
      .update({ statement_numbers: change.statement_numbers })
      .eq("id", change.id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  }
}

/**
 * Create the import for a Nextcloud file and start reading it. The same file is imported
 * once: a repeat returns the existing import, and reads it again only if it had failed.
 */
export async function queueStatementImport(
  userId: string,
  req: ImportRequest,
): Promise<{ import: QueuedImport; deduplicated: boolean }> {
  const conn = await getConnection(userId);
  if (!conn?.access_token) {
    throw new ImportRefused(
      "Nextcloud is not connected in Cash-Flow. Connect it in Settings.",
      409,
    );
  }
  // Built from the stored server URL, never taken from the client.
  const url = fileLink(trimBaseUrl(conn.base_url), req.path, req.file_id);

  const existing = await findExisting(userId, req.external_id, url);
  if (existing) return resume(userId, existing, req);

  const { data, error } = await supabaseAdmin
    .from("statement_imports")
    .insert({
      user_id: userId,
      account_id: req.account_id,
      name: normalizeStatementName(req.name),
      file_name: (req.path.split("/").filter(Boolean).pop() ?? "file").slice(0, 200),
      file_source: "nextcloud",
      external_url: url,
      external_id: req.external_id,
      external_path: req.path,
      status: "processing",
    })
    .select(COLS)
    .single();
  if (error) {
    // The same file sent twice at once: the other request created it.
    const other = error.code === "23505" && (await findExisting(userId, req.external_id, url));
    if (other) return { import: other, deduplicated: true };
    throw new Error(error.message);
  }
  start(userId, data);
  return { import: data, deduplicated: false };
}

/** Also finds a file imported by hand on the page, which has a link but no external id. */
async function findExisting(
  userId: string,
  externalId: string,
  url: string,
): Promise<QueuedImport | null> {
  for (const [column, value] of [
    ["external_id", externalId],
    ["external_url", url],
  ] as const) {
    const { data, error } = await supabaseAdmin
      .from("statement_imports")
      .select(COLS)
      .eq("user_id", userId)
      .eq(column, value)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data;
  }
  return null;
}

async function resume(userId: string, imp: QueuedImport, req: ImportRequest) {
  if (importState(imp) === "failed") {
    const again = await claim(userId, imp, {
      account_id: req.account_id,
      external_path: req.path,
      external_url: imp.external_url,
    });
    if (again) {
      start(userId, again);
      return { import: again, deduplicated: true };
    }
  }
  return { import: imp, deduplicated: true };
}

/** Set a failed import back to processing. Null when another request was faster. */
async function claim(
  userId: string,
  imp: QueuedImport,
  patch: Partial<Pick<QueuedImport, "account_id" | "external_path" | "external_url">> = {},
): Promise<QueuedImport | null> {
  const { data, error } = await supabaseAdmin
    .from("statement_imports")
    .update({ ...patch, status: "processing", error_message: null })
    .eq("id", imp.id)
    .eq("user_id", userId)
    .eq("updated_at", imp.updated_at)
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** The Retry button. False when there is nothing to retry. */
export async function retryQueuedImport(userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("statement_imports")
    .select(COLS)
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.external_path || importState(data) !== "failed") return false;
  const claimed = await claim(userId, data);
  if (claimed) start(userId, claimed);
  return !!claimed;
}

function start(userId: string, imp: QueuedImport): void {
  void readImport(userId, imp).catch((e: unknown) =>
    log.error({ event: "statements.import.unrecorded_failure", userId, err: String(e) }),
  );
}

/**
 * Where the connected Nextcloud user has the file. The sender may be signed in as someone
 * else, for whom a shared folder has another path, while the file id is the same for all.
 */
async function currentPath(userId: string, imp: QueuedImport): Promise<string> {
  const fileId = /\/f\/(\d+)$/.exec(imp.external_url ?? "")?.[1];
  if (!fileId) return imp.external_path ?? "";
  const [file] = (await filesById(userId, [fileId])).filter((e) => !e.is_dir);
  // Not the sent path instead: another file of this user could be there.
  if (!file) {
    throw new Error(
      "The Nextcloud user connected in Cash-Flow can't see this file. Share its folder with that user in Nextcloud, then retry.",
    );
  }
  return file.path;
}

/** Read the file into the import. Ends in "matched", or in "failed" with the reason. */
export async function readImport(userId: string, imp: QueuedImport): Promise<void> {
  try {
    const file = await downloadFile(userId, await currentPath(userId, imp));
    await runStatementExtraction(supabaseAdmin, userId, {
      import_id: imp.id,
      account_id: imp.account_id,
      file_name: file.name.slice(0, 200),
      file_base64: Buffer.from(file.bytes).toString("base64"),
      file_type: file.mime,
      window_days: imp.match_window_days,
      external_url: imp.external_url,
      external_source: "nextcloud",
    });
  } catch (e) {
    const reason = isReconnectError(e)
      ? "Nextcloud is no longer connected. Connect it again in Settings."
      : e instanceof Error
        ? e.message
        : String(e);
    log.warn({ event: "statements.import.failed", userId, importId: imp.id, err: reason });
    const { error } = await supabaseAdmin
      .from("statement_imports")
      .update({ status: "failed", error_message: reason.slice(0, 500) })
      .eq("id", imp.id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
    return;
  }
  try {
    await classifyOpenStatementLines(supabaseAdmin, userId, imp.id, true);
  } catch (e) {
    // Suggested fields are a bonus; the import itself is complete.
    log.warn({ event: "statements.import.classify_failed", userId, err: String(e) });
  }
  try {
    await suggestStatementRepayments(supabaseAdmin, userId, imp.id);
  } catch (e) {
    log.warn({ event: "statements.import.repayments_failed", userId, err: String(e) });
  }
}
