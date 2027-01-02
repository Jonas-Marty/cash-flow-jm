import { expect, it } from "vitest";
import { pagedRows } from "./pagedRows";

/** A table behind a server that never answers with more than 1000 rows. */
const table = (size: number) => async (from: number, to: number) => ({
  data: Array.from({ length: size }, (_, i) => i).slice(from, Math.min(to + 1, from + 1000)),
  error: null,
});

it.each([0, 999, 1000, 1001, 2500])("reads all of %i rows", async (size) => {
  const r = await pagedRows(table(size), 5000);
  expect(r).toMatchObject({ complete: true, error: null });
  expect(r.rows).toEqual(Array.from({ length: size }, (_, i) => i));
});

it("says when there are more rows than it may read", async () => {
  const r = await pagedRows(table(2500), 2000);
  expect(r.rows).toHaveLength(2000);
  expect(r.complete).toBe(false);
});

it("passes an error on", async () => {
  const r = await pagedRows(async () => ({ data: null, error: { message: "down" } }), 10);
  expect(r.error?.message).toBe("down");
});
