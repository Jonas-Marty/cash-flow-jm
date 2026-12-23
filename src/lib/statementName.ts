export const STATEMENT_NAME_MAX = 200;

/** What a statement import is called on screen: its own name, else the file's. */
export function statementName(imp: { name?: string | null; file_name: string }): string {
  return imp.name?.trim() || imp.file_name;
}

/** The value to store: trimmed, and null when blank so the file name shows again. */
export function normalizeStatementName(name: string | null | undefined): string | null {
  return name?.trim() || null;
}
