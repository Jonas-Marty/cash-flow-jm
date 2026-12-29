import { describe, expect, it } from "vitest";
import type { NcEntry } from "./nextcloudDav";
import {
  attachmentFileId,
  attachmentPatch,
  fileIdFromLink,
  importPatch,
  pathFromFolderLink,
  pickEntry,
} from "./nextcloudNames";

const BASE = "https://cloud.example.com";
const OTHER = BASE.replace("cloud", "old");
const FOLDER_LINK = `${BASE}/apps/files/?dir=%2FBelege&scrollto=alt%20%26%20neu.pdf`;

const file = (path: string, id = "42"): NcEntry => ({
  name: path.split("/").pop()!,
  path,
  file_id: id,
  link_url: `${BASE}/f/${id}`,
  mime: "application/pdf",
  size: 1,
  modified: null,
  created: null,
  is_dir: false,
});

const att = (over = {}) => ({
  id: "a",
  display_name: "scan.pdf",
  link_url: `${BASE}/f/42`,
  external_id: "42" as string | null,
  external_path: "/Belege/scan.pdf" as string | null,
  ...over,
});

describe("reading links", () => {
  it("finds the file id in a permalink", () => {
    expect(fileIdFromLink(`${BASE}/f/42`, BASE)).toBe("42");
    expect(fileIdFromLink(`${BASE}/index.php/f/42`, BASE)).toBe("42");
    expect(fileIdFromLink(`${BASE}/apps/files/files/42?dir=/Belege`, BASE)).toBe("42");
    expect(fileIdFromLink(FOLDER_LINK, BASE)).toBeNull();
  });

  it("ignores ids of another server, where they name other files", () => {
    expect(fileIdFromLink(`${OTHER}/f/42`, BASE)).toBeNull();
    expect(fileIdFromLink(`${BASE}.evil.com/f/42`, BASE)).toBeNull();
    expect(attachmentFileId(att({ link_url: `${OTHER}/f/42` }), BASE)).toBeNull();
  });

  it("falls back to the link when an attachment has no usable id", () => {
    expect(attachmentFileId(att({ external_id: null }), BASE)).toBe("42");
    expect(attachmentFileId(att({ external_id: "paperless-7" }), BASE)).toBe("42");
  });

  it("finds the path in a folder link", () => {
    expect(pathFromFolderLink(FOLDER_LINK, BASE)).toBe("/Belege/alt & neu.pdf");
    expect(pathFromFolderLink(`${BASE}/apps/files/?dir=/&scrollto=a.pdf`, BASE)).toBe("/a.pdf");
    expect(pathFromFolderLink(`${BASE}/f/42`, BASE)).toBeNull();
  });
});

describe("attachmentPatch", () => {
  it("changes nothing when the file is where it was", () => {
    expect(attachmentPatch(att(), file("/Belege/scan.pdf"), BASE)).toBeNull();
  });

  it("follows a rename, twice in a row", () => {
    const first = attachmentPatch(att(), file("/Belege/Migros.pdf"), BASE);
    expect(first).toEqual({ display_name: "Migros.pdf", external_path: "/Belege/Migros.pdf" });
    const second = attachmentPatch({ ...att(), ...first }, file("/2026/Coop.pdf"), BASE);
    expect(second).toEqual({ display_name: "Coop.pdf", external_path: "/2026/Coop.pdf" });
  });

  it("keeps a title the API caller chose", () => {
    const a = att({ display_name: "Rechnung Zahnarzt" });
    expect(attachmentPatch(a, file("/Belege/neu.pdf"), BASE)).toEqual({
      external_path: "/Belege/neu.pdf",
    });
    // Without a path nothing says whether the name was the file's: keep it.
    expect(attachmentPatch({ ...a, external_path: null }, file("/neu.pdf"), BASE)).toEqual({
      external_path: "/neu.pdf",
    });
  });

  it("turns a folder link into a permalink", () => {
    const a = att({
      display_name: "alt & neu.pdf",
      link_url: FOLDER_LINK,
      external_id: null,
      external_path: null,
    });
    expect(attachmentPatch(a, file("/Belege/alt & neu.pdf"), BASE)).toEqual({
      link_url: `${BASE}/f/42`,
      external_id: "42",
      external_path: "/Belege/alt & neu.pdf",
    });
  });
});

describe("importPatch", () => {
  const imp = { id: "i", file_name: "doc.pdf", external_url: `${BASE}/f/42` };

  it("follows the file name", () => {
    expect(importPatch(imp, file("/doc.pdf"), BASE)).toBeNull();
    expect(importPatch(imp, file("/Visa August.pdf"), BASE)).toEqual({
      file_name: "Visa August.pdf",
    });
  });

  it("turns a folder link into a permalink", () => {
    const old = { ...imp, file_name: "alt & neu.pdf", external_url: FOLDER_LINK };
    expect(importPatch(old, file("/Belege/alt & neu.pdf"), BASE)).toEqual({
      external_url: `${BASE}/f/42`,
    });
  });
});

describe("pickEntry", () => {
  const both = [file("/Shared/a.pdf"), file("/Mine/b.pdf"), file("/c.pdf", "43")];
  it("prefers the known path, else takes the first", () => {
    expect(pickEntry(both, "42", "/Mine/b.pdf")?.path).toBe("/Mine/b.pdf");
    expect(pickEntry(both, "42", "/gone.pdf")?.path).toBe("/Shared/a.pdf");
    expect(pickEntry(both, "99", null)).toBeNull();
  });
});
