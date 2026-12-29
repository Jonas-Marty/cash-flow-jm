// Server-only: writes current Nextcloud names onto attachments and statement
// imports. The rows are read and written with the caller's own client, so RLS
// decides what they may touch.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  attachmentFileId,
  attachmentPatch,
  fileIdFromLink,
  importPatch,
  pathFromFolderLink,
  pickEntry,
} from "@/lib/nextcloudNames";
import { log } from "@/lib/logger";
import type { NcEntry } from "@/lib/nextcloudDav";
import { fileAtPath, filesById, getConnection, trimBaseUrl } from "./nextcloud.server";

export async function refreshNames(
  sb: SupabaseClient<Database>,
  userId: string,
  ids: { attachments: string[]; imports: string[] },
): Promise<{ attachments: string[]; imports: string[] }> {
  const done = { attachments: [] as string[], imports: [] as string[] };
  const conn = await getConnection(userId);
  if (!conn?.access_token) return done;
  const base = trimBaseUrl(conn.base_url);

  const [atts, imps] = await Promise.all([
    ids.attachments.length
      ? sb
          .from("transaction_attachments")
          .select("id, display_name, link_url, external_id, external_path")
          .eq("source", "nextcloud")
          .in("id", ids.attachments)
      : { data: [], error: null },
    ids.imports.length
      ? sb
          .from("statement_imports")
          .select("id, file_name, external_url")
          .eq("file_source", "nextcloud")
          .in("id", ids.imports)
      : { data: [], error: null },
  ]);
  if (atts.error) throw new Error(atts.error.message);
  if (imps.error) throw new Error(imps.error.message);

  const rows = [
    ...(atts.data ?? []).map((a) => ({
      fileId: attachmentFileId(a, base),
      // Links from before file ids were stored: the path is all there is.
      oldPath: pathFromFolderLink(a.link_url, base),
      knownPath: a.external_path,
      save: async (file: NcEntry) => {
        const patch = attachmentPatch(a, file, base);
        if (!patch) return;
        const { error } = await sb.from("transaction_attachments").update(patch).eq("id", a.id);
        if (error) throw new Error(error.message);
        done.attachments.push(a.id);
      },
    })),
    ...(imps.data ?? []).map((i) => ({
      fileId: fileIdFromLink(i.external_url, base),
      oldPath: pathFromFolderLink(i.external_url, base),
      knownPath: null,
      save: async (file: NcEntry) => {
        const patch = importPatch(i, file, base);
        if (!patch) return;
        const { error } = await sb.from("statement_imports").update(patch).eq("id", i.id);
        if (error) throw new Error(error.message);
        done.imports.push(i.id);
      },
    })),
  ];

  const fileIds = [...new Set(rows.flatMap((r) => r.fileId ?? []))];
  const found = fileIds.length ? await filesById(userId, fileIds) : [];
  for (const r of rows) {
    // One file that fails must not hide the changes already saved for others.
    try {
      const file = r.fileId
        ? pickEntry(found, r.fileId, r.knownPath)
        : r.oldPath
          ? await fileAtPath(userId, r.oldPath)
          : null;
      // Not found means deleted, unshared or moved out of reach: keep what we have.
      if (file) await r.save(file);
    } catch (e) {
      log.warn({
        event: "nextcloud.refresh_name_failed",
        err: e instanceof Error ? e.message : String(e),
        userId,
      });
    }
  }
  return done;
}
