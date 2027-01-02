import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";

/**
 * Write off a reimbursable: attribute whatever you are not getting back (or the
 * surplus you were overpaid) to an envelope.
 *
 * The cash already moved when the original was booked, so this creates **no
 * transaction** — it re-categorises the original and the transactions that
 * settled it, which is what the dialog has always promised. Charging the
 * envelope with `original − refunds` is the same reimbursement rule used for
 * shared costs (architecture §3.7), so it lands the true net cost and works in
 * both directions: 132.60 spent with 17.40 refunded charges 115.20, while 19.50
 * lent and 20.00 returned credits 0.50.
 *
 * Returns the ids of settling transactions that were left alone because they
 * also settle other reimbursables, where a single category would be a guess.
 */
export async function writeOffReimbursable(
  supabase: SupabaseClient<Database>,
  originalTxId: string,
  opts: { categoryId: string; note?: string | null },
): Promise<{ skippedSettlingIds: string[] }> {
  const { data: orig, error: loadErr } = await supabase
    .from("transactions")
    .select("*")
    .eq("id", originalTxId)
    .single();
  if (loadErr) throw loadErr;
  if (!orig) throw new Error("Original transaction not found");
  const o = orig;
  if (!o.is_reimbursable) throw new Error("Transaction is not reimbursable");
  if (o.type === "transfer") throw new Error("Transfers cannot be written off");

  const { data: myLinks, error: linksErr } = await supabase
    .from("transaction_reimbursements")
    .select("settling_transaction_id")
    .eq("original_transaction_id", originalTxId);
  if (linksErr) throw linksErr;
  const settlingIds = [
    ...new Set(
      (myLinks ?? []).map(
        (l) => (l as { settling_transaction_id: string }).settling_transaction_id,
      ),
    ),
  ];

  // A refund that also settles someone else's reimbursable cannot be moved to
  // this envelope without guessing on their behalf; leave it and say so.
  const skippedSettlingIds: string[] = [];
  const movableSettlingIds: string[] = [];
  if (settlingIds.length > 0) {
    const { data: shared, error: sharedErr } = await supabase
      .from("transaction_reimbursements")
      .select("settling_transaction_id, original_transaction_id")
      .in("settling_transaction_id", settlingIds);
    if (sharedErr) throw sharedErr;
    const originalsBySettling = new Map<string, Set<string>>();
    for (const r of (shared ?? []) as Array<{
      settling_transaction_id: string;
      original_transaction_id: string;
    }>) {
      const set = originalsBySettling.get(r.settling_transaction_id) ?? new Set<string>();
      set.add(r.original_transaction_id);
      originalsBySettling.set(r.settling_transaction_id, set);
    }
    for (const id of settlingIds) {
      if ((originalsBySettling.get(id)?.size ?? 1) > 1) skippedSettlingIds.push(id);
      else movableSettlingIds.push(id);
    }
  }

  const baseNote = (opts.note ?? "").trim();
  const noteParts = [o.note?.trim(), "#writeoff", baseNote].filter(Boolean);

  const { error: updErr } = await supabase
    .from("transactions")
    .update({
      category_id: opts.categoryId,
      reimbursable_status: "written_off",
      reimbursable_writeoff_category_id: opts.categoryId,
      note: noteParts.join(" ") || null,
    })
    .eq("id", originalTxId);
  if (updErr) throw updErr;

  if (movableSettlingIds.length > 0) {
    const { error: settErr } = await supabase
      .from("transactions")
      .update({ category_id: opts.categoryId })
      .in("id", movableSettlingIds);
    if (settErr) throw settErr;
  }

  return { skippedSettlingIds };
}
