// Keeping stored Nextcloud names in step with the files they point at. Pure
// rules only; nextcloudNames.server.ts asks Nextcloud and writes the result.
import type { NcEntry } from "./nextcloudDav";

export interface AttachmentRef {
  id: string;
  display_name: string;
  link_url: string;
  external_id: string | null;
  external_path: string | null;
}

export interface ImportRef {
  id: string;
  file_name: string;
  external_url: string | null;
}

/** The part of a link after the server's address, or null when it leads to another server. */
function afterBase(link: string | null, base: string): string | null {
  if (!link?.startsWith(`${base}/`)) return null;
  return link.slice(base.length).replace(/^\/index\.php(?=\/)/, "");
}

/** The file id in a permalink on this server: /f/<fileid>, or the address Nextcloud turns it into. */
export function fileIdFromLink(link: string | null, base: string): string | null {
  return (
    afterBase(link, base)?.match(/^\/(?:f|apps\/files\/files)\/(\d{1,20})(?:[/?#]|$)/)?.[1] ?? null
  );
}

/** The file's path in a link of the older kind, which names a folder and a file in it. */
export function pathFromFolderLink(link: string | null, base: string): string | null {
  const rest = afterBase(link, base);
  if (!rest || !/^\/apps\/files\/?\?/.test(rest)) return null;
  const params = new URL(rest, "http://x").searchParams;
  const name = params.get("scrollto");
  if (!name) return null;
  return `${(params.get("dir") ?? "/").replace(/\/+$/, "")}/${name}`;
}

/**
 * The id of an attachment's file. File ids only mean something on the server
 * that gave them, so a link to another server has none here.
 */
export function attachmentFileId(a: AttachmentRef, base: string): string | null {
  if (afterBase(a.link_url, base) === null) return null;
  if (a.external_id && /^\d{1,20}$/.test(a.external_id)) return a.external_id;
  return fileIdFromLink(a.link_url, base);
}

const baseName = (path: string) => path.split("/").filter(Boolean).pop() ?? "";

/** Only the fields that differ, or null when nothing does. */
function changed<T extends object>(before: T, after: T): Partial<T> | null {
  const keys = (Object.keys(after) as (keyof T)[]).filter((k) => before[k] !== after[k]);
  return keys.length ? (Object.fromEntries(keys.map((k) => [k, after[k]])) as Partial<T>) : null;
}

/**
 * What to change on an attachment whose file is now `file`. The shown name
 * follows only if it was the file's name before: the public API lets a caller
 * choose another one, and that one stays.
 */
export function attachmentPatch(
  a: AttachmentRef,
  file: NcEntry,
  base: string,
): Partial<Omit<AttachmentRef, "id">> | null {
  const oldPath = a.external_path ?? pathFromFolderLink(a.link_url, base);
  const followed = oldPath !== null && baseName(oldPath) === a.display_name;
  const { id: _id, ...before } = a;
  return changed(before, {
    display_name: followed ? file.name : a.display_name,
    // A folder link breaks on the next rename; the permalink does not.
    link_url: pathFromFolderLink(a.link_url, base) ? file.link_url : a.link_url,
    external_id: a.external_id ?? file.file_id,
    external_path: file.path,
  });
}

/**
 * What to change on a statement import whose file is now `file`. Always the
 * file name: a name the user gave the import is a column of its own.
 */
export function importPatch(
  i: ImportRef,
  file: NcEntry,
  base: string,
): Partial<Omit<ImportRef, "id">> | null {
  const { id: _id, ...before } = i;
  return changed(before, {
    file_name: file.name.slice(0, 200),
    external_url: pathFromFolderLink(i.external_url, base) ? file.link_url : i.external_url,
  });
}

/** Of the places one file shows up (it can be shared twice), the known one if it is still there. */
export function pickEntry(entries: NcEntry[], fileId: string, knownPath: string | null) {
  const same = entries.filter((e) => e.file_id === fileId);
  return same.find((e) => e.path === knownPath) ?? same[0] ?? null;
}
