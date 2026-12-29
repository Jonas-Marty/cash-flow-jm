import { expect, it } from "vitest";
import { importState } from "./statementImportState";

const now = Date.parse("2026-12-29T12:00:00Z");

it.each([
  ["matched", "2026-01-01T00:00:00Z", "ready"],
  ["extracted", null, "ready"],
  ["failed", "2026-12-29T11:59:00Z", "failed"],
  ["processing", "2026-12-29T11:50:00Z", "processing"],
  // The server restarted while reading: nothing will ever finish this one.
  ["processing", "2026-12-29T11:30:00Z", "failed"],
])("%s since %s is %s", (status, updated_at, state) => {
  expect(importState({ status, updated_at }, now)).toBe(state);
});
