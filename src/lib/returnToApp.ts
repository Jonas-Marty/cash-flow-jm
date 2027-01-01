/**
 * Handing a new transaction back to the app whose link opened /add.
 *
 * Another app (the AI Document Router) opens the form in a tab of its own and keeps its
 * page, with whatever was typed there, open behind it. So this goes back by telling that
 * page which transaction was saved and closing the tab, not by loading a URL over here.
 * That also means a link can never redirect anyone to a foreign site.
 */

export const TRANSACTION_CREATED = "cashflow:transaction-created";

export interface ReturnTarget {
  /** The only origin the message is delivered to. */
  origin: string;
  /** The caller's own reference, echoed so that it knows what the transaction is for. */
  ref: string | null;
}

/** Reads `return_to` and `return_ref`; null unless `return_to` is an http(s) address. */
export function returnTargetFrom(
  returnTo: string | null,
  returnRef: string | null,
): ReturnTarget | null {
  if (!returnTo) return null;
  try {
    const url = new URL(returnTo);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return { origin: url.origin, ref: returnRef || null };
  } catch {
    return null;
  }
}

/**
 * Tells the page that opened this tab about the saved transaction and closes the tab.
 * Without such a page (opened from an installed app, say) nothing happens, and the
 * form carries on as after any other save.
 */
export function returnToApp(
  target: ReturnTarget,
  created: { id: string; occurred_on: string },
  win: Pick<Window, "opener" | "close"> = window,
): boolean {
  const opener = win.opener as Window | null;
  if (!opener || opener.closed) return false;
  opener.postMessage(
    {
      type: TRANSACTION_CREATED,
      ref: target.ref,
      transaction_id: created.id,
      occurred_on: created.occurred_on,
    },
    target.origin,
  );
  win.close();
  return true;
}
