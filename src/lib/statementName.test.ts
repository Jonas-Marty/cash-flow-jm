import { describe, expect, it } from "vitest";
import { normalizeStatementName, statementName } from "./statementName";

describe("statementName", () => {
  it("prefers the import's own name", () => {
    expect(statementName({ name: "Visa August", file_name: "doc_8842.pdf" })).toBe("Visa August");
  });

  it.each([null, undefined, "", "   "])("falls back to the file name for %j", (name) => {
    expect(statementName({ name, file_name: "doc_8842.pdf" })).toBe("doc_8842.pdf");
  });
});

describe("normalizeStatementName", () => {
  it("trims a name and turns a blank one into null", () => {
    expect(normalizeStatementName("  Visa August ")).toBe("Visa August");
    expect(normalizeStatementName("   ")).toBeNull();
    expect(normalizeStatementName(undefined)).toBeNull();
  });
});
