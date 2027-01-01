/** PostgREST caps an answer at 1000 rows, whatever limit the query asks for. */
const PAGE = 1000;

interface Page<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Reads a query page by page, up to `max` rows. The query needs a stable order.
 * `complete` is false when there are more rows than `max`.
 */
export async function pagedRows<T>(
  page: (from: number, to: number) => PromiseLike<Page<T>>,
  max: number,
): Promise<{ rows: T[]; complete: boolean; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { rows, complete: false, error };
    rows.push(...(data ?? []));
    if (rows.length > max) return { rows: rows.slice(0, max), complete: false, error: null };
    if ((data ?? []).length < PAGE) return { rows, complete: true, error: null };
  }
}
