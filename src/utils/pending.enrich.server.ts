// Server-only: proposes category / description / note / tags / place for
// pending rows nobody has looked at yet, categorised or not. The user's own history goes first; whatever it
// cannot place goes to the AI connection bound to `pending_enrich`.
//
// Best effort throughout. A row nobody could place keeps `suggested_at` NULL,
// so the next trigger — the next POST from the phone, the next visit to
// /pending, an AI connection being switched on — picks it up again. Nothing
// here ever writes category_id or description; that stays the user's tap.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { log } from "@/lib/logger";
import { pagedRows } from "@/lib/pagedRows";
import {
  PENDING_SYSTEM,
  arrivalText,
  buildPendingPrompt,
  inOwnSpelling,
  resolvePromptRefs,
  similarBookings,
  suggestFromArrivals,
  type PastBooking,
} from "@/lib/pendingExamples";
import {
  MIN_HISTORY_CONFIDENCE,
  locatedHistory,
  parseModelSuggestions,
  suggestFromHistory,
  suggestPlaceForRow,
  type HistorySuggestion,
  type HistoryTx,
} from "@/lib/pendingSuggest";
import type { TxLocation } from "@/lib/location";
import { buildPlaceTable, refsNear, renderPlaceTable } from "@/lib/locationSuggest";
import { resolveEndpoint } from "./ai.server";
import { suggestPendingRepayments } from "./repaymentSuggest.server";
import { callJsonModel } from "./statements.server";

export interface EnrichSummary {
  /** Rows looked at in this run. */
  rows: number;
  /** Rows history could place. */
  history: number;
  /** Rows the model placed. */
  ai: number;
  /** Incoming rows that may pay back an open expense. */
  repayments: number;
  /** What happened to the rows history could not place. */
  ai_status: "ok" | "not_needed" | "unavailable" | "error";
  error?: string;
}

interface PendingRow {
  id: string;
  description: string | null;
  external_info: string | null;
  location_label: string | null;
  /** What the capturing device measured, if it measured anything. */
  latitude: number | string | null;
  longitude: number | string | null;
  location_accuracy_m: number | string | null;
  type: string;
  amount: number;
  occurred_on: string;
  source_account_id: string;
  original: unknown;
  suggested_at: string | null;
}

interface CategoryRow {
  id: string;
  name: string;
  group_id: string | null;
  rolls_over: boolean;
  archived: boolean;
}

interface AccountRow {
  id: string;
  name: string;
  currency_code: string;
  archived: boolean;
}

interface GroupRow {
  id: string;
  name: string;
  kind: string | null;
}

const ROW_LIMIT = 60;
const HISTORY_LIMIT = 3000;
const HISTORY_DAYS = 365;
/** How many of the user's own titles go along, by the connection's context level. */
const TITLE_LIMIT: Record<string, number> = { compact: 100, full: 200, xl: 400 };
/** Rows per request: a long list makes a model skim. */
const ROWS_PER_CALL = 15;
/**
 * From here on history is sure enough to answer alone. Below it the model
 * decides, with the same bookings in front of it: one past "Coop" somewhere in
 * the text is a hint, not an answer. Without a model the hint is still offered.
 */
const HISTORY_ALONE_CONFIDENCE = 0.85;

/** One run per user at a time; a second trigger joins the run in flight. */
const running = new Map<string, Promise<EnrichSummary>>();

/**
 * Fills suggestions for the user's uncategorised pending rows.
 *
 * `force` re-examines rows that were already looked at (the "Suggest" button);
 * the default only touches rows with `suggested_at` NULL, which is what every
 * automatic trigger wants.
 */
export function enrichPending(
  userId: string,
  opts: { force?: boolean } = {},
): Promise<EnrichSummary> {
  const inFlight = running.get(userId);
  if (inFlight) return inFlight;
  const run = Promise.all([
    enrich(userId, !!opts.force),
    suggestPendingRepayments(supabaseAdmin, userId, opts.force).catch((e: unknown) => {
      log.warn({ event: "pending.repayments_failed", userId, err: String(e) });
      return 0;
    }),
  ])
    .then(([summary, repayments]) => ({ ...summary, repayments }))
    .finally(() => running.delete(userId));
  running.set(userId, run);
  return run;
}

async function enrich(userId: string, force: boolean): Promise<EnrichSummary> {
  const summary: EnrichSummary = {
    rows: 0,
    history: 0,
    ai: 0,
    repayments: 0,
    ai_status: "not_needed",
  };

  let q = supabaseAdmin
    .from("pending_transactions")
    .select(
      "id, description, external_info, location_label, latitude, longitude, location_accuracy_m, type, amount, occurred_on, source_account_id, original, suggested_at",
    )
    .eq("user_id", userId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(ROW_LIMIT);
  // Asked for explicitly (the Suggest button): look at every pending row again,
  // including ones already categorised or already stamped. The automatic
  // triggers stay cheap and only pick up rows nobody has looked at yet. A
  // category the user already picked does not end the look: the pass proposes
  // description, note, tags and place too. A saved edit never clears the
  // stamp, so editing a row does not buy another model call.
  if (!force) q = q.is("suggested_at", null);
  const { data: rowsData, error: rowsErr } = await q;
  if (rowsErr) throw new Error(rowsErr.message);
  const rows: PendingRow[] = ((rowsData || []) as PendingRow[]).map((r) => ({
    ...r,
    amount: Number(r.amount),
  }));
  summary.rows = rows.length;
  if (rows.length === 0) return summary;

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - HISTORY_DAYS);
  const sinceISO = since.toISOString().slice(0, 10);
  const [txPages, arrivedPages, { data: catData }, { data: accData }] = await Promise.all([
    pagedRows(
      (first, last) =>
        supabaseAdmin
          .from("transactions")
          .select(
            "id, occurred_on, description, amount, type, source_account_id, category_id, note, latitude, longitude, location_accuracy_m, location_label, location_source",
          )
          .eq("user_id", userId)
          .gte("occurred_on", sinceISO)
          .order("occurred_on", { ascending: false })
          .order("id")
          .range(first, last),
      HISTORY_LIMIT,
    ),
    // What each confirmed row arrived as: the link between a bank's text and
    // the title the user gave it.
    pagedRows(
      (first, last) =>
        supabaseAdmin
          .from("pending_transactions")
          .select("id, description, external_info, original, confirmed_transaction_id")
          .eq("user_id", userId)
          .eq("status", "confirmed")
          .not("confirmed_transaction_id", "is", null)
          .gte("occurred_on", sinceISO)
          .order("occurred_on", { ascending: false })
          .order("id")
          .range(first, last),
      HISTORY_LIMIT,
    ),
    supabaseAdmin
      .from("categories")
      .select("id, name, group_id, rolls_over, archived")
      .eq("user_id", userId),
    supabaseAdmin
      .from("accounts")
      .select("id, name, currency_code, archived")
      .eq("user_id", userId),
  ]);
  const readError = txPages.error ?? arrivedPages.error;
  if (readError) throw new Error(readError.message);
  const arrivedByTx = new Map(
    arrivedPages.rows.map((p) => [p.confirmed_transaction_id as string, arrivalText(p)]),
  );
  const history: PastBooking[] = (
    txPages.rows as (HistoryTx & {
      id: string;
      amount: number | string;
      source_account_id: string;
    })[]
  ).map((t) => ({
    ...t,
    amount: Number(t.amount),
    arrived: arrivedByTx.get(t.id)?.trim() || null,
  }));
  const categories = ((catData || []) as CategoryRow[]).filter((c) => !c.archived);
  const validCategoryIds = new Set<string>(categories.map((c) => c.id));
  const now = new Date().toISOString();

  // Where each row was captured, judged from its own fix against the places the
  // user has been before. Computed up front because every write site below has
  // to be able to offer it: a row the model answers still deserves the place
  // geometry found, and a row nobody could place may have a place and nothing
  // else. Costs nothing when no row carries coordinates.
  const located = locatedHistory(history);
  const placeByRow = new Map<string, { location: TxLocation; confidence: number }>();
  for (const row of rows) {
    const hit = located.length ? suggestPlaceForRow(row, located) : null;
    if (hit) placeByRow.set(row.id, hit);
  }

  // ---- 1. history ---------------------------------------------------------
  const unresolved: PendingRow[] = [];
  const hints = new Map<string, HistorySuggestion>();
  const usable = (h: HistorySuggestion | null) =>
    h &&
    h.confidence >= MIN_HISTORY_CONFIDENCE &&
    (!h.category_id || validCategoryIds.has(h.category_id))
      ? h
      : null;
  for (const row of rows) {
    const arrivals = suggestFromArrivals({ arrived: arrivalText(row), type: row.type }, history);
    const same = arrivals && usable(arrivals) ? arrivals : null;
    const s = same ?? usable(suggestFromHistory(row, history));
    const place = placeByRow.get(row.id);
    const sure = !!s && (!!same || s.confidence >= HISTORY_ALONE_CONFIDENCE);
    if (!sure) {
      unresolved.push(row);
      if (s) hints.set(row.id, s);
    }
    // Written now rather than after the model: the model may be unreachable,
    // and what the user's own books suggest should not wait on a local
    // endpoint being switched on. An unsure row keeps `suggested_at` NULL on
    // purpose, so the automatic triggers still bring it back once a
    // connection exists. A row looked at before keeps what it has until the
    // model has answered: a forced run must not trade a good answer for a hint.
    if (!s && !place) continue;
    if (!sure && row.suggested_at) continue;
    await supabaseAdmin
      .from("pending_transactions")
      .update({
        ...(s
          ? {
              suggested_description: inOwnSpelling(s.description, history),
              suggested_category_id: s.category_id,
              suggested_note: s.note,
              suggested_tags: same?.tags ?? [],
            }
          : {}),
        // The description match is the stronger claim about where this was.
        suggested_location: s?.location ?? place?.location ?? null,
        suggestion_source: "history",
        suggestion_confidence: s?.confidence ?? place?.confidence ?? null,
        ...(sure ? { suggested_at: now } : {}),
      })
      .eq("id", row.id)
      .eq("user_id", userId);
    if (sure) summary.history += 1;
  }
  if (unresolved.length === 0) return summary;

  // ---- 2. the model -------------------------------------------------------
  let resolved: Awaited<ReturnType<typeof resolveEndpoint>>;
  try {
    resolved = await resolveEndpoint(userId, "pending_enrich", null);
  } catch (e) {
    // No connection configured, or none reachable. Rows stay unmarked so
    // the next trigger tries again — this is the "local model is off right
    // now" case, and it must not cost the user a suggestion for good.
    summary.ai_status = "unavailable";
    summary.history += hints.size;
    summary.error = e instanceof Error ? e.message : String(e);
    log.info({
      event: "pending.enrich.ai_unavailable",
      userId,
      rows: unresolved.length,
      err: summary.error,
    });
    return summary;
  }

  try {
    const { creds, endpoint } = resolved;
    // "off" is a chat preference — without the category list the model has
    // nothing to pick from, so the pass always sends at least the compact one.
    const titleLimit = TITLE_LIMIT[endpoint.context_level] ?? TITLE_LIMIT.compact;

    const groupIds = [
      ...new Set(categories.map((c) => c.group_id).filter((g): g is string => !!g)),
    ];
    const { data: groupData } = groupIds.length
      ? await supabaseAdmin.from("category_groups").select("id, name, kind").in("id", groupIds)
      : { data: [] as GroupRow[] };
    const groupById = new Map(((groupData || []) as GroupRow[]).map((g) => [g.id, g]));

    const accounts = (accData || []) as AccountRow[];
    const currencyCode = accounts.find((a) => !a.archived)?.currency_code ?? "CHF";
    const accName = new Map(accounts.map((a) => [a.id, a.name]));

    // The shortlist the model may choose a place from, and which of it is in
    // reach of each row. Names and dates only — no coordinate and no distance
    // reaches the provider. The ordering carries "nearest first", which is all
    // the model needs, and metres would be the one geographic quantity in the
    // payload. See renderPlaceTable's test, which fails if either comes back.
    const placeTable = located.length ? buildPlaceTable(located) : [];
    const refsByRow = new Map<string, string[]>();
    if (placeTable.length) {
      for (const r of unresolved) {
        const lat = r.latitude == null ? null : Number(r.latitude);
        const lng = r.longitude == null ? null : Number(r.longitude);
        if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const acc = r.location_accuracy_m == null ? null : Number(r.location_accuracy_m);
        const refs = refsNear(placeTable, {
          latitude: lat,
          longitude: lng,
          accuracy_m: acc != null && Number.isFinite(acc) ? acc : null,
        });
        if (refs.length) refsByRow.set(r.id, refs);
      }
    }
    const arrivedRows = unresolved.map((r) => ({ ...r, arrived: arrivalText(r) }));
    const similar = similarBookings(arrivedRows, history);
    const placeByRef = new Map(placeTable.map((p) => [p.ref, p.location]));

    // One account per request: the model only sees bookings from the account
    // the payment came in on.
    const batches: (typeof arrivedRows)[] = [];
    for (const accountId of new Set(arrivedRows.map((r) => r.source_account_id))) {
      const own = arrivedRows.filter((r) => r.source_account_id === accountId);
      for (let from = 0; from < own.length; from += ROWS_PER_CALL)
        batches.push(own.slice(from, from + ROWS_PER_CALL));
    }
    for (const batch of batches) {
      const prompt = buildPendingPrompt({
        rows: batch,
        past: history.filter((t) => t.source_account_id === batch[0].source_account_id),
        similar,
        categories: categories.map((c) => {
          const g = c.group_id ? groupById.get(c.group_id) : undefined;
          return {
            id: c.id,
            name: c.name,
            group: g?.name ?? null,
            kind: c.rolls_over ? "savings" : (g?.kind ?? null),
          };
        }),
        accountName: (id) => accName.get(id) ?? "-",
        currencyCode,
        titleLimit,
        // The places block and the `near` lines appear together or not at all.
        places: batch.some((r) => refsByRow.has(r.id)) ? renderPlaceTable(placeTable) : "",
        nearRefs: refsByRow,
      });
      const json = await callJsonModel(creds, PENDING_SYSTEM, prompt.text, {
        userId,
        fileName: null,
        source: "rows",
        part: `${batch.length} rows`,
        kind: "pending_enrich",
        logRequest: true,
      });
      const suggestions = parseModelSuggestions(
        resolvePromptRefs(json, prompt),
        new Set(batch.map((r) => r.id)),
        validCategoryIds,
        new Map([...refsByRow].map(([id, refs]) => [id, new Set(refs)])),
      );

      for (const row of batch) {
        const s = suggestions.get(row.id);
        // The model is still never asked for a place: it could only guess a
        // label, and a location without coordinates cannot be applied. The place
        // here is the one geometry found, carried through so this write does not
        // erase what stage 1 established.
        // The model's answer is a ref into the table the server built, so the
        // coordinates come from here rather than from anything it said. Its
        // choice wins over the geometric one: it had the notification text, which
        // is the evidence that tells two neighbouring shops apart.
        const chosen = s?.place_ref ? (placeByRef.get(s.place_ref) ?? null) : null;
        const place = placeByRow.get(row.id) ?? null;
        const hint = hints.get(row.id) ?? null;
        await supabaseAdmin
          .from("pending_transactions")
          .update(
            s
              ? {
                  suggested_description: s.description && inOwnSpelling(s.description, history),
                  suggested_category_id: s.category_id,
                  suggested_note: s.note,
                  suggested_location: chosen ?? hint?.location ?? place?.location ?? null,
                  suggested_tags: s.tags,
                  suggestion_source: "ai",
                  suggestion_confidence: s.confidence,
                  suggested_at: now,
                }
              : hint
                ? // The model had nothing better than the past bookings.
                  {
                    suggested_description: inOwnSpelling(hint.description, history),
                    suggested_category_id: hint.category_id,
                    suggested_note: hint.note,
                    suggested_location: hint.location ?? place?.location ?? null,
                    suggested_tags: [],
                    suggestion_source: "history",
                    suggestion_confidence: hint.confidence,
                    suggested_at: now,
                  }
                : // Looked, found nothing the model could add. Marked so the
                  // automatic triggers stop re-asking; "Suggest" forces another
                  // look. A place found by geometry is not nothing, and stays —
                  // attributed to history, because that is what found it.
                  {
                    suggested_description: null,
                    suggested_category_id: null,
                    suggested_note: null,
                    suggested_location: place?.location ?? null,
                    suggested_tags: [],
                    suggestion_source: place ? "history" : null,
                    suggestion_confidence: place?.confidence ?? null,
                    suggested_at: now,
                  },
          )
          .eq("id", row.id)
          .eq("user_id", userId);
        if (s) summary.ai += 1;
        else if (hint) summary.history += 1;
      }
    }
    summary.ai_status = "ok";
  } catch (e) {
    summary.ai_status = "error";
    summary.error = e instanceof Error ? e.message : String(e);
    log.warn({
      event: "pending.enrich.ai_error",
      userId,
      rows: unresolved.length,
      err: summary.error,
    });
  }
  return summary;
}
