import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { baseAmount } from "@/lib/baseValues";

export type TransactionLink = Database["public"]["Tables"]["transaction_links"]["Row"];
export type TransactionLinkKind = Database["public"]["Enums"]["transaction_link_kind"];
export type TransactionLinkMember = Database["public"]["Tables"]["transaction_link_members"]["Row"];

export const LINK_KINDS: TransactionLinkKind[] = ["purchase", "event", "trip", "other"];

/**
 * A link's signed total per currency symbol, expenses negative. Transfers
 * move money between own accounts and are left out. Display only.
 */
export function linkTotals(
  members: { type: string; amount: number | string; source_account_id: string }[],
  symbolOf: (accountId: string) => string,
): [string, number][] {
  const m = new Map<string, number>();
  for (const tx of members) {
    if (tx.type === "transfer") continue;
    const sym = symbolOf(tx.source_account_id);
    const sign = tx.type === "expense" ? -1 : 1;
    m.set(sym, (m.get(sym) ?? 0) + sign * Number(tx.amount));
  }
  return Array.from(m.entries());
}

/**
 * The same total in the main currency, foreign bookings at their stored value
 * (architecture.md §3.14). Null when nothing foreign is in the link, so there is
 * nothing to convert; "incomplete" when a foreign booking has no value yet.
 */
export function linkConvertedTotal(
  members: {
    type: string;
    amount: number | string;
    base_amount?: number | string | null;
    source_account_id: string;
  }[],
  isForeign: (accountId: string) => boolean,
): number | "incomplete" | null {
  const counted = members.filter((tx) => tx.type !== "transfer");
  const foreign = counted.filter((tx) => isForeign(tx.source_account_id));
  if (foreign.length === 0) return null;
  if (foreign.some((tx) => tx.base_amount == null)) return "incomplete";
  const cents = counted.reduce(
    (sum, tx) => sum + (tx.type === "expense" ? -1 : 1) * Math.round(baseAmount(tx) * 100),
    0,
  );
  return cents / 100;
}

export async function fetchTransactionLinks(): Promise<TransactionLink[]> {
  const { data, error } = await supabase
    .from("transaction_links")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function fetchTransactionLinkMembers(): Promise<TransactionLinkMember[]> {
  const { data, error } = await supabase.from("transaction_link_members").select("*");
  if (error) throw error;
  return data ?? [];
}

export async function createTransactionLink(input: {
  title: string;
  kind?: TransactionLinkKind;
  note?: string | null;
  planned_on?: string | null;
}): Promise<TransactionLink> {
  const { data: userData, error: uErr } = await supabase.auth.getUser();
  if (uErr) throw uErr;
  const userId = userData.user?.id;
  if (!userId) throw new Error("Not authenticated");
  const { data, error } = await supabase
    .from("transaction_links")
    .insert({
      user_id: userId,
      title: input.title.trim(),
      kind: input.kind ?? "purchase",
      note: input.note?.trim() || null,
      planned_on: input.planned_on || null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function updateTransactionLink(
  id: string,
  patch: Partial<Pick<TransactionLink, "title" | "kind" | "note" | "planned_on">>,
): Promise<void> {
  const { error } = await supabase.from("transaction_links").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteTransactionLink(id: string): Promise<void> {
  const { error } = await supabase.from("transaction_links").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Attach a transaction to a link. Because `transaction_id` is the PK, this
 * upsert atomically moves the transaction from any previous link to the new one.
 */
export async function attachTransactionToLink(
  transactionId: string,
  linkId: string,
): Promise<void> {
  const { error } = await supabase
    .from("transaction_link_members")
    .upsert({ transaction_id: transactionId, link_id: linkId }, { onConflict: "transaction_id" });
  if (error) throw error;
}

export async function detachTransactionFromLink(transactionId: string): Promise<void> {
  const { error } = await supabase
    .from("transaction_link_members")
    .delete()
    .eq("transaction_id", transactionId);
  if (error) throw error;
}
/**
 * Attach many transactions to the same link in chunked upserts. Because
 * `transaction_id` is the PK, transactions already in another link are moved.
 */
export async function attachTransactionsToLink(
  transactionIds: string[],
  linkId: string,
): Promise<number> {
  const rows = transactionIds.map((transaction_id) => ({ transaction_id, link_id: linkId }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase
      .from("transaction_link_members")
      .upsert(rows.slice(i, i + 200), { onConflict: "transaction_id" });
    if (error) throw error;
  }
  return rows.length;
}
