import { formatAmountInput } from "@/lib/amountInput";
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { format, parseISO, type Locale } from "date-fns";
import { Plus, Pencil, Copy, Trash2, Sparkles } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { RecurringAiDialog } from "@/components/RecurringAiDialog";
import { listAIEndpoints } from "@/utils/ai.functions";
import {
  subscribePendingRuleDraft,
  takePendingRuleDraft,
  type RuleHandoff,
} from "@/lib/ai/recurringHandoff";
import { ChevronDown, ChevronRight } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchAccounts,
  fetchCategories,
  fetchCategoryGroups,
  fetchRecurringRules,
  describeSchedule,
  previewRecurringRule,
  archiveRecurringRule,
  applyRecurringRuleBackfill,
  fetchSettings,
  fetchTransactions,
  fetchOccurrencesForRule,
  createPendingOccurrence,
  deletePendingOccurrence,
  fetchPendingProposals,
  reattachProposals,
  type RecurringRule,
  type RecurringOccurrence,
  type DayRule,
  type WeekendAdjust,
  type TxType,
} from "@/lib/finance";
import { PostOccurrenceDialog } from "@/components/PostOccurrenceDialog";
import { Link } from "@tanstack/react-router";
import {
  isRuleFinished,
  seriesStep,
  weekendShift,
  periodBoundsForDue,
  parseISODate,
  toISODate,
  type RuleShape,
} from "@/lib/recurrence";
import { useI18n } from "@/i18n";
import { RuleGuide } from "@/components/onboarding/RuleGuide";
import { useRunningGuide } from "@/components/onboarding/useGuides";
import {
  RULE_GUIDES,
  renameDraft,
  salaryDraft,
  subscriptionDraft,
  withPeriodOfPayment,
} from "@/lib/guides";
import { startIncomeThisMonth } from "@/lib/onboarding";
import { DateInput } from "@/components/DateInput";
import { useQuery as useRQuery } from "@tanstack/react-query";
import {
  interpolate,
  resolveFormatLocale,
  describeTokens,
  findDroppedTokens,
  type TokenInfo,
} from "@/lib/placeholders";
import { TagAutocompleteTextarea } from "@/components/TagAutocomplete";
import { validateSliceTemplate } from "@/lib/recurringSlices";
import { computeSliceAmounts } from "@/lib/recurringSlices";
import { Markdown } from "@/components/Markdown";
import { Trash2 as TrashIcon } from "lucide-react";

import {
  duplicateDraft,
  emptyDraft,
  emptySlice,
  ruleToDraft,
  todayStr,
  type Draft,
  type SliceDraft,
} from "@/lib/recurringDraft";

function nextDueDate(r: RecurringRule, from = new Date()): Date | null {
  const start = parseISODate(r.starts_on);
  const end = r.ends_on ? parseISODate(r.ends_on) : null;
  for (let n = 0; n < 400; n++) {
    const due = seriesStep(
      start,
      r.execution_day_rule,
      r.execution_day_of_month,
      r.recurrence_interval,
      n,
    );
    if (end && due > end) return null;
    if (due < start) continue;
    const eff = weekendShift(due, r.execution_weekend_adjustment);
    if (eff >= from) return eff;
  }
  return null;
}

const isFinished = (r: RecurringRule) =>
  isRuleFinished(r, {
    hasOpen: !!r.open_entry?.length,
    lastDueOn: r.last_entry?.[0]?.due_on ?? null,
  });

export function RecurringRulesCard() {
  const { t, locale, lang } = useI18n();
  const qc = useQueryClient();
  const rulesQ = useQuery({ queryKey: ["recurring_rules"], queryFn: fetchRecurringRules });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  // Past transactions feed the #tag autocomplete in the note field, mirroring
  // the experience in the Add Transaction dialog.
  const txQ = useQuery({ queryKey: ["transactions"], queryFn: () => fetchTransactions() });

  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft>(emptyDraft());
  // The guides for recurring bookings run on this card and its dialog.
  const guide = useRunningGuide(RULE_GUIDES);
  const [guideSaved, setGuideSaved] = React.useState(false);

  // When editing, fetch the rule's existing occurrences so we can show what is
  // already posted vs. pending and decide whether to expose the "fill past
  // dates" backfill block or the smaller "fill the gap" variant.
  const occStatsQ = useQuery({
    queryKey: ["recurring_occurrences_for_rule", draft.id],
    enabled: !!draft.id && open,
    queryFn: () => fetchOccurrencesForRule(draft.id!),
  });
  const ruleOccurrences = React.useMemo(() => occStatsQ.data ?? [], [occStatsQ.data]);
  const occStats = React.useMemo(() => {
    const all = occStatsQ.data ?? [];
    const posted = all.filter((o) => o.status === "posted");
    const pending = all.filter((o) => o.status === "pending");
    const lastPostedEffOn = posted.length
      ? posted.reduce((a, b) => (a.effective_on > b.effective_on ? a : b)).effective_on
      : null;
    return { postedCount: posted.length, pendingCount: pending.length, lastPostedEffOn };
  }, [occStatsQ.data]);

  const isNew = !draft.id;
  const startsPast = !!draft.starts_on && draft.starts_on < todayStr();
  // Per-row actions in the preview only make sense when the listed dates match
  // what the *saved* rule produces. While the draft schedule differs, hide them.
  const savedRule = React.useMemo(
    () => (draft.id ? ((rulesQ.data ?? []).find((r) => r.id === draft.id) ?? null) : null),
    [rulesQ.data, draft.id],
  );
  const scheduleDirty = React.useMemo(() => {
    if (!savedRule) return true;
    const saved: RuleShape = {
      starts_on: savedRule.starts_on,
      ends_on: savedRule.ends_on || null,
      recurrence_interval: savedRule.recurrence_interval,
      execution_day_rule: savedRule.execution_day_rule,
      execution_day_of_month: savedRule.execution_day_of_month ?? null,
      execution_weekend_adjustment: savedRule.execution_weekend_adjustment,
      period_day_rule: savedRule.period_day_rule,
      period_day_of_month: savedRule.period_day_of_month ?? null,
      period_offset_months:
        savedRule.period_offset_months ??
        (savedRule.period_offset ?? 0) * (savedRule.recurrence_interval ?? 1),
    };
    return JSON.stringify(saved) !== JSON.stringify(draftRuleShape(draft));
  }, [savedRule, draft]);

  // Single-occurrence post dialog opened from a preview row. `placeholder`
  // marks occurrences we created on the fly so we can clean them up on cancel.
  const [postTarget, setPostTarget] = React.useState<{
    occ: RecurringOccurrence & { rule: RecurringRule };
    runNumber: number;
    description: string | null;
    note: string | null;
    placeholder: boolean;
  } | null>(null);

  const openPostForRow = async (row: {
    occurrence: (RecurringOccurrence & { rule: RecurringRule }) | null;
    due_on: string;
    effective_on: string;
    runNumber: number;
    description: string | null;
    note: string | null;
  }) => {
    if (!draft.id) return;
    try {
      const occ =
        row.occurrence ?? (await createPendingOccurrence(draft.id, row.due_on, row.effective_on));
      setPostTarget({
        occ,
        runNumber: row.runNumber,
        description: row.description,
        note: row.note,
        placeholder: !row.occurrence,
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const closePostDialog = async () => {
    const target = postTarget;
    setPostTarget(null);
    if (target?.placeholder) {
      try {
        await deletePendingOccurrence(target.occ.id);
      } catch {
        /* ignore */
      }
    }
    qc.invalidateQueries({ queryKey: ["recurring_occurrences_for_rule", draft.id] });
    qc.invalidateQueries({ queryKey: ["recurring_rules"] });
  };
  // "Fresh" past start: new rule, or editing a rule that has nothing posted yet.
  // User picks from 3 backfill modes (none / post / pending).
  const freshPastMode = startsPast && (isNew || occStats.postedCount === 0);
  // "Gap" mode: editing a rule that already has posted history, but starts_on
  // is in the past (gap between last posted and today, or simply the user just
  // changed starts_on backwards). Only 2 choices to avoid silent auto-post.
  const gapPastMode = !isNew && occStats.postedCount > 0 && startsPast && !freshPastMode;
  const showBackfill = freshPastMode || gapPastMode;

  // Will the save trigger any past auto-post?
  // - Fresh mode + backfill="post" → applyRecurringRuleBackfill creates posted txs.
  // - Edit with auto_post on + past pending occurrences that will remain (or be
  //   re-created): Pass 1 of process_recurring_rules will auto-post them.
  const deterministicAuto = draft.auto_post && !draft.is_variable_amount && !draft.is_variable_date;

  // Reset backfill choice when the mode changes so a stale "post" choice from a
  // previous draft doesn't silently apply in gap mode (where it's hidden).
  React.useEffect(() => {
    if (!showBackfill && draft.backfill !== "none") {
      setDraft((d) => ({ ...d, backfill: "none" }));
    } else if (gapPastMode && draft.backfill === "post") {
      setDraft((d) => ({ ...d, backfill: "none" }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBackfill, gapPastMode]);

  // Pre-save confirm gate state.
  const [pendingConfirm, setPendingConfirm] = React.useState<{
    count: number;
    sum: number;
  } | null>(null);

  // Track which text field is focused so a placeholder click inserts at the
  // caret of that field (description Input or note Textarea). Defaults to
  // description when the dialog opens.
  const descRef = React.useRef<HTMLInputElement | null>(null);
  const noteRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [activeField, setActiveField] = React.useState<"description" | "note">("description");

  // For slice fields, remember which slice + which field (description/note) is
  // currently focused so the shared PlaceholderPalette inserts at the right caret.
  const sliceDescRefs = React.useRef<Array<HTMLInputElement | null>>([]);
  const sliceNoteRefs = React.useRef<Array<HTMLTextAreaElement | null>>([]);
  const [activeSlice, setActiveSlice] = React.useState<{
    idx: number;
    field: "description" | "note";
  } | null>(null);

  const openAdd = async () => {
    if (guide.running) {
      // The guide can be faster than this page: wait for what fills the form.
      const [categories, groups, accounts] = await Promise.all([
        qc.ensureQueryData({ queryKey: ["categories"], queryFn: fetchCategories }),
        qc.ensureQueryData({ queryKey: ["category_groups"], queryFn: fetchCategoryGroups }),
        qc.ensureQueryData({ queryKey: ["accounts"], queryFn: fetchAccounts }),
      ]);
      const fallbackName = t("start.budgets.income_default");
      setDraft(
        guide.running === "salary"
          ? salaryDraft({ categories, groups, accounts, fallbackName })
          : subscriptionDraft(accounts),
      );
    } else setDraft(emptyDraft());
    setOpen(true);
  };
  /** For the fields that decide when is paid: in a guide the period follows them. */
  const setSchedule = (next: Draft) =>
    setDraft(guide.running && !next.id ? withPeriodOfPayment(guide.running, next) : next);
  const openEdit = (r: RecurringRule) => {
    setDraft(ruleToDraft(r));
    setOpen(true);
  };
  // A copy opens as a new rule (the dialog keys its title off `draft.id`), so
  // saving never touches the original. For a subscription that changed its
  // billing cycle: end the old rule, copy it, adjust the dates.
  const openDuplicate = (r: RecurringRule) => {
    setDraft(duplicateDraft(r));
    setOpen(true);
  };

  // ✨ AI-prepared drafts: from the dialog below, or handed over by the chat.
  const aiListFn = useServerFn(listAIEndpoints);
  const aiQ = useQuery({ queryKey: ["ai_endpoints"], queryFn: () => aiListFn() });
  const aiEnabled = (aiQ.data?.endpoints ?? []).some((e) => e.enabled);
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiInfo, setAiInfo] = React.useState<Omit<RuleHandoff, "draft"> | null>(null);
  const openFromAi = React.useCallback((h: RuleHandoff) => {
    setDraft(h.draft);
    setAiInfo({
      warnings: h.warnings,
      notes: h.notes,
      similar_rule: h.similar_rule,
      source_file: h.source_file,
    });
    setOpen(true);
    document.getElementById("recurring")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  React.useEffect(() => {
    const take = () => {
      const h = takePendingRuleDraft();
      if (h) openFromAi(h);
    };
    take();
    return subscribePendingRuleDraft(take);
  }, [openFromAi]);
  // Drop the AI note when the dialog closes, i.e. on an open → closed change.
  // Not on "is closed": on mount this effect runs after the hand-off above has
  // opened the dialog, still sees the first render's `open === false`, and
  // would wipe the note of a draft that just arrived from the chat.
  const wasOpen = React.useRef(open);
  React.useEffect(() => {
    if (wasOpen.current && !open) setAiInfo(null);
    wasOpen.current = open;
  }, [open]);
  const aiWarning = (w: string): string => {
    const [code, ...rest] = w.split(":");
    const arg = rest.join(":");
    const key = `recurring.ai.warn.${code}`;
    const text = t(key, { value: arg });
    return text === key ? w : text;
  };

  // Deep link: /settings#rule-<id> scrolls to this card and opens the rule editor.
  const hash = useRouterState({ select: (s) => s.location.hash });
  const handledHash = React.useRef<string | null>(null);
  React.useEffect(() => {
    const id = (hash ?? "").replace(/^#/, "").startsWith("rule-")
      ? (hash ?? "").replace(/^#/, "").slice(5)
      : null;
    if (!id || handledHash.current === id) return;
    const rule = (rulesQ.data ?? []).find((r) => r.id === id);
    if (!rule) return;
    handledHash.current = id;
    document.getElementById("recurring")?.scrollIntoView({ behavior: "smooth", block: "start" });
    openEdit(rule);
  }, [hash, rulesQ.data]);

  const save = async (opts: { confirmedPastPost?: boolean } = {}) => {
    if (!draft.name.trim()) {
      toast.error(t("toast.name_required"));
      return;
    }
    if (!draft.source_account_id) {
      toast.error(t("toast.account_required"));
      return;
    }
    if (draft.type === "transfer" && !draft.destination_account_id) {
      toast.error(t("toast.dest_required"));
      return;
    }
    if (!draft.is_variable_amount) {
      const amt = Number(draft.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        toast.error(t("toast.amount_required"));
        return;
      }
    }
    const estParsed = draft.estimated_amount.trim() === "" ? null : Number(draft.estimated_amount);
    if (
      draft.is_variable_amount &&
      estParsed != null &&
      (!Number.isFinite(estParsed) || estParsed < 0)
    ) {
      toast.error(t("toast.amount_required"));
      return;
    }
    // Split rules cannot be transfers and need slice validation.
    if (draft.is_split && draft.type === "transfer") {
      toast.error(t("recurring.split.no_transfer"));
      return;
    }
    let slicePayload: Array<{
      sort_order: number;
      amount: number | null;
      amount_ratio: number | null;
      category_id: string | null;
      description: string | null;
      note: string | null;
      is_reimbursable: boolean;
      reimbursable_counterparty: string | null;
      reimbursable_reason: string | null;
    }> = [];
    if (draft.is_split) {
      slicePayload = draft.slices.map((s, idx) => ({
        sort_order: idx,
        amount: draft.is_variable_amount ? null : Number(s.amount.replace(",", ".")) || 0,
        amount_ratio: draft.is_variable_amount
          ? Number(s.amount_ratio.replace(",", ".")) || 0
          : null,
        category_id: s.category_id || null,
        description: s.description.trim() || null,
        note: s.note.trim() || null,
        is_reimbursable: s.is_reimbursable,
        reimbursable_counterparty: s.is_reimbursable
          ? s.reimbursable_counterparty.trim() || null
          : null,
        reimbursable_reason: s.is_reimbursable ? s.reimbursable_reason.trim() || null : null,
      }));
      const validationErr = validateSliceTemplate(
        slicePayload.map((p) => ({ amount: p.amount, amount_ratio: p.amount_ratio })),
        draft.is_variable_amount ? null : Number(draft.amount) || 0,
      );
      if (validationErr) {
        toast.error(validationErr);
        return;
      }
    }
    // Pre-save confirmation gate: if the save will silently create real past
    // transactions, open a confirm dialog before touching the DB.
    if (!opts.confirmedPastPost && deterministicAuto && startsPast) {
      // Number of past occurrences that would actually be created (computed by
      // ImpactSummary from the live preview). No rows → nothing to confirm.
      const n = (window as unknown as { __recImpactPastCount?: number }).__recImpactPastCount ?? 0;
      const willPostPast =
        n > 0 &&
        ((freshPastMode && draft.backfill === "post") ||
          // Edit case: only when the user actually asked to fill the past.
          // "none" leaves history untouched, so no confirmation is needed.
          (!isNew && draft.backfill !== "none"));
      if (willPostPast) {
        const totalAmt = draft.is_variable_amount
          ? Number(draft.estimated_amount) || 0
          : Number(draft.amount) || 0;
        setPendingConfirm({ count: n, sum: totalAmt * n });
        return;
      }
    }

    const payload = {
      name: draft.name.trim(),
      type: draft.type,
      amount: draft.is_variable_amount ? null : Number(draft.amount) || 0,
      is_variable_amount: draft.is_variable_amount,
      estimated_amount: draft.is_variable_amount ? estParsed : null,
      source_account_id: draft.source_account_id,
      destination_account_id: draft.type === "transfer" ? draft.destination_account_id : null,
      category_id:
        draft.type !== "transfer" && !draft.is_split && draft.category_id
          ? draft.category_id
          : null,
      description: draft.is_split ? null : draft.description.trim() || null,
      note: draft.is_split ? null : draft.note.trim() || null,
      recurrence_interval: draft.recurrence_interval,
      execution_day_rule: draft.execution_day_rule,
      execution_day_of_month:
        draft.execution_day_rule === "FixedDay" ? Number(draft.execution_day_of_month) || 1 : null,
      execution_weekend_adjustment: draft.execution_weekend_adjustment,
      period_day_rule: draft.period_day_rule,
      period_day_of_month:
        draft.period_day_rule === "FixedDay" ? Number(draft.period_day_of_month) || 1 : null,
      period_offset_months: draft.period_offset_months,
      starts_on: draft.starts_on,
      ends_on: draft.ends_on || null,
      auto_post: draft.is_variable_amount || draft.is_variable_date ? false : draft.auto_post,
      is_variable_date: draft.is_variable_date,
      is_split: draft.is_split,
    };
    let savedId: string | undefined = draft.id;
    let keptProposals: Awaited<ReturnType<typeof fetchPendingProposals>> = [];
    if (isNew) {
      const { data, error } = await supabase
        .from("recurring_rules")
        .insert(payload)
        .select("id")
        .single();
      if (error) {
        toast.error(error.message);
        return;
      }
      savedId = data?.id;
    } else {
      const { error } = await supabase.from("recurring_rules").update(payload).eq("id", draft.id!);
      if (error) {
        toast.error(error.message);
        return;
      }
      try {
        keptProposals = await fetchPendingProposals(draft.id!);
      } catch (e) {
        toast.error((e as Error).message);
        return;
      }
      // Schedule/amount/account/etc. may have changed — wipe pending occurrences
      // so they get regenerated from the new rule. Posted ones stay (they have
      // real transactions attached).
      const { error: delErr } = await supabase
        .from("recurring_occurrences")
        .delete()
        .eq("rule_id", draft.id!)
        .eq("status", "pending");
      if (delErr) {
        toast.error(delErr.message);
        return;
      }
    }
    // Replace slices wholesale (simpler than diffing).
    if (savedId) {
      await supabase.from("recurring_rule_slices").delete().eq("rule_id", savedId);
      if (draft.is_split && slicePayload.length >= 2) {
        const rows = slicePayload.map((p) => ({ ...p, rule_id: savedId! }));
        const { error: insErr } = await supabase.from("recurring_rule_slices").insert(rows);
        if (insErr) {
          toast.error(insErr.message);
          return;
        }
      }
    }
    // Apply the explicit backfill choice when the user actually saw the block
    // (fresh past mode for new/edited rules without history, or gap mode for
    // edits that already have posted occurrences).
    // A failure here used to be reported and then immediately buried under the
    // "saved" toast, which is how a backfill that never ran looked like nothing
    // happening at all. The rule really is saved, so say so, but say the rest.
    let backfillFailed = false;
    if (savedId && draft.starts_on < todayStr() && (freshPastMode || gapPastMode)) {
      try {
        await applyRecurringRuleBackfill(savedId, draft.backfill);
      } catch (e) {
        backfillFailed = true;
        toast.error(t("recurring.toast.backfill_failed", { msg: (e as Error).message }));
      }
    }
    // Process to generate future pending occurrences immediately
    try {
      await supabase.rpc("process_recurring_rules", { p_today: todayStr() });
    } catch {
      /* non-fatal */
    }
    if (savedId && keptProposals.length > 0) {
      try {
        await reattachProposals(
          {
            id: savedId,
            is_variable_amount: draft.is_variable_amount,
            recurrence_interval: draft.recurrence_interval,
          },
          keptProposals,
        );
      } catch (e) {
        toast.error((e as Error).message);
      }
    }
    if (guide.running === "salary" && isNew && draft.type === "income") {
      const today = parseISO(todayStr());
      const first = nextDueDate(payload as RecurringRule, today);
      const budget = categories.find((c) => c.id === payload.category_id);
      if (budget && first && format(first, "yyyy-MM") === format(today, "yyyy-MM")) {
        try {
          await startIncomeThisMonth(budget, today);
        } catch (e) {
          toast.error((e as Error).message);
        }
      }
    }
    const guideType = guide.running === "salary" ? "income" : "expense";
    if (guide.running && isNew && draft.type === guideType) setGuideSaved(true);
    if (!backfillFailed) toast.success(t("recurring.toast.saved"));
    setOpen(false);
    setPendingConfirm(null);
    qc.invalidateQueries();
  };

  const del = async (id: string) => {
    // Count posted transactions linked to this rule. If none, allow a full
    // hard-delete. If any exist, we cannot drop the rule (transactions keep
    // a FK to it) — fall back to archiving and explain why.
    const { count, error: cntErr } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("recurring_rule_id", id);
    if (cntErr) {
      toast.error(cntErr.message);
      return;
    }
    const linked = count ?? 0;
    const rule = rules.find((r) => r.id === id);
    if (linked === 0) {
      if (!confirm(t("recurring.confirm_delete_full"))) return;
      // Wipe dependents first to avoid FK errors.
      await supabase.from("recurring_occurrences").delete().eq("rule_id", id);
      await supabase.from("recurring_rule_slices").delete().eq("rule_id", id);
      const { error } = await supabase.from("recurring_rules").delete().eq("id", id);
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(t("toast.deleted"));
      qc.invalidateQueries();
      return;
    }
    if (rule?.archived) {
      toast.error(t("recurring.cannot_delete_has_tx", { n: linked }));
      return;
    }
    if (!confirm(t("recurring.archive_instead", { n: linked }))) return;
    try {
      await archiveRecurringRule(id, true);
    } catch (e) {
      return toast.error((e as Error).message);
    }
    toast.success(t("toast.archived"));
    qc.invalidateQueries();
  };

  const rules = React.useMemo(() => rulesQ.data ?? [], [rulesQ.data]);
  const sections = React.useMemo(() => {
    const active: RecurringRule[] = [],
      ended: RecurringRule[] = [],
      archived: RecurringRule[] = [];
    for (const r of rules) {
      if (r.archived) archived.push(r);
      else if (isFinished(r)) ended.push(r);
      else active.push(r);
    }
    return { active, ended, archived };
  }, [rules]);

  const accounts = accountsQ.data ?? [];
  const categories = categoriesQ.data ?? [];
  const accountName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "—";

  const [archivedOpen, setArchivedOpen] = React.useState(false);

  const renderRule = (r: RecurringRule) => {
    // The last entry can be booked before its date, so a finished rule may
    // still have a date ahead that no longer matters.
    const next = isFinished(r) ? null : nextDueDate(r, new Date());
    const open = r.open_entry?.[0]?.effective_on;
    return (
      <li key={r.id} className="flex items-center justify-between gap-2 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium truncate">{r.name}</span>
            <Badge variant="outline" className="text-[10px]">
              {r.auto_post ? t("recurring.auto_badge") : t("recurring.manual_badge")}
            </Badge>
            {r.is_variable_amount && (
              <Badge variant="outline" className="text-[10px]">
                {t("recurring.variable_badge")}
              </Badge>
            )}
            {r.is_variable_date && (
              <Badge variant="outline" className="text-[10px]">
                {t("recurring.variable_date_badge")}
              </Badge>
            )}
            {r.is_split && (
              <Badge variant="outline" className="text-[10px]">
                {t("recurring.split_badge")}
              </Badge>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {r.is_variable_amount
              ? r.estimated_amount != null
                ? `~${Number(r.estimated_amount).toFixed(2)}`
                : t("recurring.variable_badge")
              : Number(r.amount ?? 0).toFixed(2)}{" "}
            · {describeSchedule(r, t)} · {accountName(r.source_account_id)}
          </div>
          <div className="text-xs text-muted-foreground">
            {next
              ? t("recurring.next_due", { x: format(next, "PP", { locale }) })
              : open
                ? t("recurring.still_open", { x: format(parseISO(open), "PP", { locale }) })
                : t("recurring.no_more")}
          </div>
          {r.is_split && r.slices && r.slices.length > 0 && (
            <ul className="mt-1 space-y-0.5 border-l border-dashed border-border/60 pl-2 text-xs text-muted-foreground">
              {r.slices.map((s) => {
                const cat = categories.find((c) => c.id === s.category_id);
                const amt =
                  s.amount_ratio != null
                    ? `${Math.round(Number(s.amount_ratio) * 100)}%`
                    : s.amount != null
                      ? Number(s.amount).toFixed(2)
                      : "—";
                return (
                  <li key={s.id} className="flex items-center gap-1.5">
                    <span className="tabular-nums">{amt}</span>
                    <span>·</span>
                    <span className="truncate">{cat?.name ?? t("common.none")}</span>
                    {s.description && (
                      <>
                        <span>·</span>
                        <span className="truncate">{s.description}</span>
                      </>
                    )}
                    {s.is_reimbursable && (
                      <Badge variant="outline" className="ml-1 text-[10px]">
                        🔁
                      </Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => openEdit(r)}
            aria-label={t("recurring.edit")}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => openDuplicate(r)}
            aria-label={t("recurring.duplicate")}
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => del(r.id)}
            aria-label={t("common.delete")}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </li>
    );
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{t("recurring.title")}</CardTitle>
        <div className="flex items-center gap-2">
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* A span, because a disabled button fires no hover events. */}
                <span tabIndex={aiEnabled ? -1 : 0}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!aiEnabled}
                    onClick={() => setAiOpen(true)}
                  >
                    <Sparkles className="h-4 w-4" /> {t("recurring.ai.button")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                <p>{aiEnabled ? t("recurring.ai.button_hint") : t("recurring.ai.disabled_hint")}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Button size="sm" onClick={openAdd} data-tour="rule-add">
            <Plus className="h-4 w-4" /> {t("recurring.add")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {rules.length === 0 ? (
          <div className="py-2 text-sm text-muted-foreground">{t("recurring.empty")}</div>
        ) : (
          <>
            {sections.active.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  {t("recurring.section_active")}
                </div>
                <ul className="divide-y">{sections.active.map(renderRule)}</ul>
              </div>
            )}
            {sections.ended.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  {t("recurring.section_ended")}
                </div>
                <ul className="divide-y opacity-70">{sections.ended.map(renderRule)}</ul>
              </div>
            )}
            {sections.archived.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setArchivedOpen((v) => !v)}
                  className="mb-1 inline-flex items-center gap-1 text-xs font-semibold uppercase text-muted-foreground hover:text-foreground"
                  aria-expanded={archivedOpen}
                >
                  {archivedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  {t("recurring.section_archived")} ({sections.archived.length})
                </button>
                {archivedOpen && (
                  <ul className="divide-y opacity-50">{sections.archived.map(renderRule)}</ul>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>

      {guide.running && (
        <RuleGuide
          key={guide.running}
          guide={guide.running}
          dialogOpen={open}
          saved={guideSaved}
          onEnd={guide.end}
        />
      )}

      <RecurringAiDialog open={aiOpen} onOpenChange={setAiOpen} onDraft={openFromAi} />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[90vh] overflow-y-auto"
          // Never close the dialog from outside interactions or Esc — only the
          // Cancel / Save buttons should dismiss, so users can't accidentally
          // lose a partially filled rule (especially when Radix Select/Popover
          // portals fire outside-events from within the dialog).
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{draft.id ? t("recurring.edit") : t("recurring.add")}</DialogTitle>
          </DialogHeader>
          {aiInfo && (
            <div className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-medium">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                {aiInfo.source_file
                  ? t("recurring.ai.banner_file", { file: aiInfo.source_file })
                  : t("recurring.ai.banner")}
              </div>
              {[...aiInfo.warnings.map(aiWarning), ...aiInfo.notes].length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {aiInfo.warnings.map((w, i) => (
                    <li key={`w${i}`}>{aiWarning(w)}</li>
                  ))}
                  {aiInfo.notes.map((n, i) => (
                    <li key={`n${i}`}>{n}</li>
                  ))}
                </ul>
              )}
              {aiInfo.similar_rule &&
                (() => {
                  const similar = (rulesQ.data ?? []).find((r) => r.id === aiInfo.similar_rule!.id);
                  if (!similar) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span>{t("recurring.ai.similar", { name: similar.name })}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => {
                          setAiInfo(null);
                          openEdit(similar);
                        }}
                      >
                        <Pencil className="mr-1 h-3 w-3" /> {t("recurring.ai.similar_edit")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => {
                          setAiInfo(null);
                          openDuplicate(similar);
                        }}
                      >
                        <Copy className="mr-1 h-3 w-3" /> {t("recurring.ai.similar_duplicate")}
                      </Button>
                    </div>
                  );
                })()}
            </div>
          )}
          <div className="grid gap-3">
            <div data-tour="rule-name">
              <Label className="text-xs">{t("recurring.field.name")}</Label>
              <Input
                value={draft.name}
                onChange={(e) =>
                  setDraft(
                    guide.running
                      ? renameDraft(draft, e.target.value)
                      : { ...draft, name: e.target.value },
                  )
                }
                placeholder="Miete"
              />
            </div>
            <div className="grid grid-cols-2 gap-3" data-tour="rule-amount">
              <div>
                <Label className="text-xs">{t("common.type")}</Label>
                <Select
                  value={draft.type}
                  onValueChange={(v) => setDraft({ ...draft, type: v as TxType })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="expense">{t("add.expense")}</SelectItem>
                    <SelectItem value="income">{t("add.income")}</SelectItem>
                    <SelectItem value="transfer">{t("add.transfer")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">
                  {draft.is_variable_amount
                    ? t("recurring.estimated_amount")
                    : t("recurring.field.amount")}
                </Label>
                <Input
                  inputMode="decimal"
                  placeholder={draft.is_variable_amount ? t("common.optional") : ""}
                  value={draft.is_variable_amount ? draft.estimated_amount : draft.amount}
                  onChange={(e) =>
                    setDraft(
                      draft.is_variable_amount
                        ? { ...draft, estimated_amount: e.target.value }
                        : { ...draft, amount: e.target.value },
                    )
                  }
                  onBlur={() =>
                    setDraft(
                      draft.is_variable_amount
                        ? { ...draft, estimated_amount: formatAmountInput(draft.estimated_amount) }
                        : { ...draft, amount: formatAmountInput(draft.amount) },
                    )
                  }
                />
              </div>
            </div>
            <div
              className="flex items-center justify-between rounded-md border p-3"
              data-tour="rule-variable"
            >
              <div className="min-w-0 pr-3">
                <Label htmlFor="variable-amount" className="text-sm">
                  {t("recurring.variable_amount")}
                </Label>
                <div className="text-xs text-muted-foreground">
                  {t("recurring.variable_amount.help")}
                </div>
              </div>
              <Switch
                id="variable-amount"
                checked={draft.is_variable_amount}
                onCheckedChange={(v) =>
                  setDraft({
                    ...draft,
                    is_variable_amount: v,
                    auto_post: v ? false : draft.auto_post,
                  })
                }
              />
            </div>
            <div data-tour="rule-account">
              <Label className="text-xs">
                {draft.type === "transfer" ? t("add.from_account") : t("add.account")}
              </Label>
              <Select
                value={draft.source_account_id}
                onValueChange={(v) => setDraft({ ...draft, source_account_id: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {accounts
                    .filter((a) => !a.archived)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {draft.type === "transfer" && (
              <div>
                <Label className="text-xs">{t("add.to_account")}</Label>
                <Select
                  value={draft.destination_account_id}
                  onValueChange={(v) => setDraft({ ...draft, destination_account_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts
                      .filter((a) => !a.archived && a.id !== draft.source_account_id)
                      .map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {draft.type !== "transfer" && !draft.is_split && (
              <div data-tour="rule-category">
                <Label className="text-xs">{t("add.category")}</Label>
                <Select
                  value={draft.category_id || "__none"}
                  onValueChange={(v) =>
                    setDraft({ ...draft, category_id: v === "__none" ? "" : v })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">{t("common.none")}</SelectItem>
                    {categories
                      .filter((c) => !c.archived)
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {!draft.is_split && (
              <>
                {(() => {
                  const dropped = Array.from(
                    new Set([
                      ...findDroppedTokens(draft.description),
                      ...findDroppedTokens(draft.note),
                    ]),
                  );
                  if (dropped.length === 0) return null;
                  return (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                      {t("recurring.dropped_tokens.warning", {
                        list: dropped.map((n) => "${" + n + "}").join(", "),
                      })}
                    </div>
                  );
                })()}
                <div className="grid gap-3" data-tour="rule-description">
                  <div>
                    <Label className="text-xs" htmlFor="rec-description">
                      {t("add.description")}
                    </Label>
                    <Input
                      id="rec-description"
                      ref={descRef}
                      value={draft.description}
                      onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                      onFocus={() => setActiveField("description")}
                    />
                  </div>
                  <PlaceholderPalette
                    formatLocaleCode={settingsQ.data?.format_locale}
                    ruleCtx={draftRuleShape(draft)}
                    onInsert={(snippet) =>
                      insertPlaceholder({
                        snippet,
                        target: activeField,
                        draft,
                        setDraft,
                        descRef,
                        noteRef,
                      })
                    }
                  />
                </div>
                <div data-tour="rule-note">
                  <Label className="text-xs" htmlFor="rec-note">
                    {t("add.note")}
                  </Label>
                  <TagAutocompleteTextarea
                    id="rec-note"
                    ref={noteRef as never}
                    value={draft.note}
                    onChange={(v) => setDraft({ ...draft, note: v })}
                    transactions={txQ.data ?? []}
                    onFocus={() => setActiveField("note")}
                    rows={3}
                  />
                </div>
              </>
            )}
            <div data-tour="rule-interval">
              <Label className="text-xs">{t("recurring.field.interval")}</Label>
              <Select
                value={String(draft.recurrence_interval)}
                onValueChange={(v) => setSchedule({ ...draft, recurrence_interval: Number(v) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t("recurring.interval.item", { n })}
                      {n === 1
                        ? ` — ${t("recurring.freq.monthly")}`
                        : n === 3
                          ? ` — ${t("recurring.freq.quarterly")}`
                          : n === 6
                            ? ` — ${t("recurring.freq.semesterly")}`
                            : n === 12
                              ? ` — ${t("recurring.freq.yearly")}`
                              : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-md border p-3 space-y-3" data-tour="rule-day">
              <div className="text-xs font-semibold uppercase text-muted-foreground">
                {t("recurring.section.execution")}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("recurring.section.execution.hint")}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">{t("recurring.field.day_rule")}</Label>
                  <Select
                    value={draft.execution_day_rule}
                    onValueChange={(v) =>
                      setSchedule({ ...draft, execution_day_rule: v as DayRule })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FixedDay">{t("recurring.day_rule.fixed_day")}</SelectItem>
                      <SelectItem value="LastDay">
                        {t("recurring.day_rule.end_of_month")}
                      </SelectItem>
                      <SelectItem value="FirstDay">
                        {t("recurring.day_rule.first_of_month")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {draft.execution_day_rule === "FixedDay" && (
                  <div>
                    <Label className="text-xs">{t("recurring.field.day_of_month")}</Label>
                    <Input
                      inputMode="numeric"
                      min={1}
                      max={31}
                      type="number"
                      value={draft.execution_day_of_month}
                      onChange={(e) =>
                        setSchedule({ ...draft, execution_day_of_month: e.target.value })
                      }
                    />
                  </div>
                )}
              </div>
              <div>
                <Label className="text-xs">{t("recurring.field.weekend")}</Label>
                <Select
                  value={draft.execution_weekend_adjustment}
                  onValueChange={(v) =>
                    setDraft({ ...draft, execution_weekend_adjustment: v as WeekendAdjust })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="None">{t("recurring.weekend.none")}</SelectItem>
                    <SelectItem value="PreviousBusinessDay">
                      {t("recurring.weekend.before")}
                    </SelectItem>
                    <SelectItem value="NextBusinessDay">{t("recurring.weekend.after")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="rounded-md border p-3 space-y-3" data-tour="rule-period">
              <div className="text-xs font-semibold uppercase text-muted-foreground">
                {t("recurring.section.period")}
              </div>
              <p className="text-xs text-muted-foreground">{t("recurring.section.period.hint")}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">{t("recurring.field.period_day_rule")}</Label>
                  <Select
                    value={draft.period_day_rule}
                    onValueChange={(v) => setDraft({ ...draft, period_day_rule: v as DayRule })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FixedDay">{t("recurring.day_rule.fixed_day")}</SelectItem>
                      <SelectItem value="LastDay">
                        {t("recurring.day_rule.end_of_month")}
                      </SelectItem>
                      <SelectItem value="FirstDay">
                        {t("recurring.day_rule.first_of_month")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {draft.period_day_rule === "FixedDay" && (
                  <div>
                    <Label className="text-xs">{t("recurring.field.day_of_month")}</Label>
                    <Input
                      inputMode="numeric"
                      min={1}
                      max={31}
                      type="number"
                      value={draft.period_day_of_month}
                      onChange={(e) => setDraft({ ...draft, period_day_of_month: e.target.value })}
                    />
                  </div>
                )}
              </div>
              <div>
                <Label className="text-xs">{t("recurring.field.first_period")}</Label>
                <Select
                  value={String(draft.period_offset_months)}
                  onValueChange={(v) => setDraft({ ...draft, period_offset_months: Number(v) })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {periodOffsetChoices(draft.period_offset_months).map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {firstPeriodLabel(draft, n, locale)}
                        <span className="ml-1 text-muted-foreground">
                          {n === 0
                            ? t("recurring.first_period.same")
                            : n < 0
                              ? t("recurring.first_period.before", { n: Math.abs(n) })
                              : t("recurring.first_period.after", { n })}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {t("recurring.first_period.hint")}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3" data-tour="rule-start">
              <div>
                <Label className="text-xs">{t("recurring.field.starts_on")}</Label>
                <DateInput
                  value={parseISO(draft.starts_on)}
                  onChange={(d) => setSchedule({ ...draft, starts_on: format(d, "yyyy-MM-dd") })}
                  locale={locale}
                />
              </div>
              <div>
                <Label className="text-xs">
                  {t("recurring.field.ends_on")} {t("common.optional")}
                </Label>
                {draft.ends_on ? (
                  <div className="flex gap-2">
                    <DateInput
                      value={parseISO(draft.ends_on)}
                      onChange={(d) => setDraft({ ...draft, ends_on: format(d, "yyyy-MM-dd") })}
                      locale={locale}
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setDraft({ ...draft, ends_on: "" })}
                    >
                      {t("common.clear")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => setDraft({ ...draft, ends_on: todayStr() })}
                  >
                    {t("common.set")}
                  </Button>
                )}
              </div>
            </div>
            <div
              className="flex items-center justify-between rounded-md border p-3"
              data-tour="rule-auto"
            >
              <div className="min-w-0 pr-3">
                <Label htmlFor="auto-post" className="text-sm">
                  {t("recurring.auto_post")}
                </Label>
                {(draft.is_variable_amount || draft.is_variable_date) && (
                  <div className="text-xs text-muted-foreground">
                    {t("recurring.variable_no_autopost")}
                  </div>
                )}
              </div>
              <Switch
                id="auto-post"
                checked={draft.auto_post && !draft.is_variable_amount && !draft.is_variable_date}
                disabled={draft.is_variable_amount || draft.is_variable_date}
                onCheckedChange={(v) => setDraft({ ...draft, auto_post: v })}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border p-3">
              <div className="min-w-0 pr-3">
                <Label htmlFor="variable-date" className="text-sm">
                  {t("recurring.variable_date")}
                </Label>
                <div className="text-xs text-muted-foreground">
                  {t("recurring.variable_date.help")}
                </div>
              </div>
              <Switch
                id="variable-date"
                checked={draft.is_variable_date}
                onCheckedChange={(v) =>
                  setDraft({
                    ...draft,
                    is_variable_date: v,
                    auto_post: v ? false : draft.auto_post,
                  })
                }
              />
            </div>
            {draft.type !== "transfer" && (
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="min-w-0 pr-3">
                  <Label htmlFor="split-rule" className="text-sm">
                    {t("recurring.split.toggle")}
                  </Label>
                  <div className="text-xs text-muted-foreground">{t("recurring.split.help")}</div>
                </div>
                <Switch
                  id="split-rule"
                  checked={draft.is_split}
                  onCheckedChange={(v) => setDraft({ ...draft, is_split: v })}
                />
              </div>
            )}
            {draft.is_split && draft.type !== "transfer" && (
              <div className="rounded-md border p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium">{t("recurring.split.slices")}</div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setDraft({ ...draft, slices: [...draft.slices, emptySlice()] })}
                  >
                    <Plus className="mr-1 h-4 w-4" /> {t("recurring.split.add_slice")}
                  </Button>
                </div>
                <PlaceholderPalette
                  formatLocaleCode={settingsQ.data?.format_locale}
                  ruleCtx={draftRuleShape(draft)}
                  onInsert={(snippet) =>
                    insertSlicePlaceholder({
                      snippet,
                      active: activeSlice,
                      draft,
                      setDraft,
                      sliceDescRefs,
                      sliceNoteRefs,
                    })
                  }
                />
                {draft.slices.map((s, idx) => (
                  <div key={idx} className="rounded-md border bg-muted/30 p-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-muted-foreground">
                        {t("recurring.split.slice", { n: idx + 1 })}
                      </div>
                      {draft.slices.length > 2 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            setDraft({ ...draft, slices: draft.slices.filter((_, i) => i !== idx) })
                          }
                          aria-label={t("recurring.split.remove_slice")}
                        >
                          <TrashIcon className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">
                          {draft.is_variable_amount
                            ? t("recurring.split.ratio")
                            : t("recurring.split.amount")}
                        </Label>
                        <Input
                          inputMode="decimal"
                          placeholder={draft.is_variable_amount ? "0.5" : ""}
                          value={draft.is_variable_amount ? s.amount_ratio : s.amount}
                          onChange={(e) => {
                            const next = [...draft.slices];
                            next[idx] = draft.is_variable_amount
                              ? { ...s, amount_ratio: e.target.value }
                              : { ...s, amount: e.target.value };
                            setDraft({ ...draft, slices: next });
                          }}
                          onBlur={() => {
                            // A ratio ("0.5") is not an amount: only amounts get cents.
                            if (draft.is_variable_amount) return;
                            const next = [...draft.slices];
                            next[idx] = { ...s, amount: formatAmountInput(s.amount) };
                            setDraft({ ...draft, slices: next });
                          }}
                        />
                      </div>
                      <div>
                        <Label className="text-xs">{t("add.category")}</Label>
                        <Select
                          value={s.category_id || "__none"}
                          onValueChange={(v) => {
                            const next = [...draft.slices];
                            next[idx] = { ...s, category_id: v === "__none" ? "" : v };
                            setDraft({ ...draft, slices: next });
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="—" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none">{t("common.none")}</SelectItem>
                            {categories
                              .filter((c) => !c.archived)
                              .map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs">{t("recurring.split.description")}</Label>
                      <Input
                        ref={(el) => {
                          sliceDescRefs.current[idx] = el;
                        }}
                        value={s.description}
                        onFocus={() => setActiveSlice({ idx, field: "description" })}
                        onChange={(e) => {
                          const next = [...draft.slices];
                          next[idx] = { ...s, description: e.target.value };
                          setDraft({ ...draft, slices: next });
                        }}
                      />
                    </div>
                    <div>
                      <Label className="text-xs">{t("recurring.split.note")}</Label>
                      <TagAutocompleteTextarea
                        ref={
                          ((el: HTMLTextAreaElement | null) => {
                            sliceNoteRefs.current[idx] = el;
                          }) as never
                        }
                        value={s.note}
                        onChange={(v) => {
                          const next = [...draft.slices];
                          next[idx] = { ...s, note: v };
                          setDraft({ ...draft, slices: next });
                        }}
                        onFocus={() => setActiveSlice({ idx, field: "note" })}
                        transactions={txQ.data ?? []}
                        rows={2}
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-md border bg-background p-2">
                      <Label htmlFor={`slice-reimb-${idx}`} className="text-xs">
                        {t("recurring.split.reimbursable")}
                      </Label>
                      <Switch
                        id={`slice-reimb-${idx}`}
                        checked={s.is_reimbursable}
                        onCheckedChange={(v) => {
                          const next = [...draft.slices];
                          next[idx] = { ...s, is_reimbursable: v };
                          setDraft({ ...draft, slices: next });
                        }}
                      />
                    </div>
                    {s.is_reimbursable && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">{t("recurring.split.counterparty")}</Label>
                          <Input
                            value={s.reimbursable_counterparty}
                            onChange={(e) => {
                              const next = [...draft.slices];
                              next[idx] = { ...s, reimbursable_counterparty: e.target.value };
                              setDraft({ ...draft, slices: next });
                            }}
                          />
                        </div>
                        <div>
                          <Label className="text-xs">{t("recurring.split.reason")}</Label>
                          <Input
                            value={s.reimbursable_reason}
                            onChange={(e) => {
                              const next = [...draft.slices];
                              next[idx] = { ...s, reimbursable_reason: e.target.value };
                              setDraft({ ...draft, slices: next });
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {freshPastMode && (
              <div className="rounded-md border p-3 space-y-2">
                <div className="text-sm font-medium">{t("recurring.backfill.title")}</div>
                <div className="grid gap-2">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="backfill"
                      className="mt-1"
                      checked={draft.backfill === "none"}
                      onChange={() => setDraft({ ...draft, backfill: "none" })}
                    />
                    <span>{t("recurring.backfill.none")}</span>
                  </label>
                  {!draft.is_variable_amount && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="radio"
                        name="backfill"
                        className="mt-1"
                        checked={draft.backfill === "post"}
                        onChange={() => setDraft({ ...draft, backfill: "post" })}
                      />
                      <span>{t("recurring.backfill.post")}</span>
                    </label>
                  )}
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="backfill"
                      className="mt-1"
                      checked={draft.backfill === "pending"}
                      onChange={() => setDraft({ ...draft, backfill: "pending" })}
                    />
                    <span>{t("recurring.backfill.pending")}</span>
                  </label>
                </div>
              </div>
            )}
            {gapPastMode && (
              <div className="rounded-md border p-3 space-y-2">
                <div className="text-sm font-medium">{t("recurring.backfill.gap_title")}</div>
                <div className="grid gap-2">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="backfill"
                      className="mt-1"
                      checked={draft.backfill === "none"}
                      onChange={() => setDraft({ ...draft, backfill: "none" })}
                    />
                    <span>{t("recurring.backfill.gap_none")}</span>
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="backfill"
                      className="mt-1"
                      checked={draft.backfill === "pending"}
                      onChange={() => setDraft({ ...draft, backfill: "pending" })}
                    />
                    <span>{t("recurring.backfill.gap_pending")}</span>
                  </label>
                </div>
              </div>
            )}
            <div>
              <PreviewPanel
                draft={draft}
                formatLocaleCode={settingsQ.data?.format_locale}
                isNew={isNew}
                postedCount={occStats.postedCount}
                pendingCount={occStats.pendingCount}
                lastPostedEffOn={occStats.lastPostedEffOn}
                showBackfillBlock={showBackfill}
                deterministicAuto={deterministicAuto}
                occurrences={ruleOccurrences}
                actionsEnabled={!isNew && !scheduleDirty}
                showSaveFirstHint={!isNew && scheduleDirty}
                onPostRow={openPostForRow}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => save()} data-tour="rule-save">
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!pendingConfirm}
        onOpenChange={(o) => {
          if (!o) setPendingConfirm(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("recurring.confirm_post_past.title")}</DialogTitle>
          </DialogHeader>
          <div className="text-sm text-muted-foreground">
            {t("recurring.confirm_post_past.body", {
              n: pendingConfirm?.count ?? 0,
              sum: (pendingConfirm?.sum ?? 0).toFixed(2),
            })}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingConfirm(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => {
                setPendingConfirm(null);
                save({ confirmedPastPost: true });
              }}
            >
              {t("recurring.confirm_post_past.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PostOccurrenceDialog
        occurrence={postTarget?.occ ?? null}
        runNumber={postTarget?.runNumber ?? 1}
        prevDate={postTarget?.occ.effective_on ?? ""}
        nextDate={null}
        initialDescription={postTarget?.description ?? undefined}
        initialNote={postTarget?.note ?? undefined}
        onClose={() => {
          void closePostDialog();
        }}
        onPosted={() => {
          setPostTarget(null);
          qc.invalidateQueries();
        }}
      />
    </Card>
  );
}

/**
 * Insert `snippet` at the caret of the currently focused field. Falls back to
 * appending if the field's selection isn't accessible (e.g. lost focus).
 */
function insertPlaceholder({
  snippet,
  target,
  draft,
  setDraft,
  descRef,
  noteRef,
}: {
  snippet: string;
  target: "description" | "note";
  draft: Draft;
  setDraft: (d: Draft) => void;
  descRef: React.RefObject<HTMLInputElement | null>;
  noteRef: React.RefObject<HTMLTextAreaElement | null>;
}): void {
  const isDesc = target === "description";
  const el: HTMLInputElement | HTMLTextAreaElement | null = isDesc
    ? descRef.current
    : noteRef.current;
  const current = isDesc ? draft.description : draft.note;
  const start = el && typeof el.selectionStart === "number" ? el.selectionStart : current.length;
  const end = el && typeof el.selectionEnd === "number" ? el.selectionEnd : current.length;
  const next = current.slice(0, start) + snippet + current.slice(end);
  if (isDesc) setDraft({ ...draft, description: next });
  else setDraft({ ...draft, note: next });
  // Restore focus + caret position after React re-render.
  const newCaret = start + snippet.length;
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    try {
      el.setSelectionRange(newCaret, newCaret);
    } catch {
      /* unsupported */
    }
  });
}

function insertSlicePlaceholder({
  snippet,
  active,
  draft,
  setDraft,
  sliceDescRefs,
  sliceNoteRefs,
}: {
  snippet: string;
  active: { idx: number; field: "description" | "note" } | null;
  draft: Draft;
  setDraft: (d: Draft) => void;
  sliceDescRefs: React.MutableRefObject<Array<HTMLInputElement | null>>;
  sliceNoteRefs: React.MutableRefObject<Array<HTMLTextAreaElement | null>>;
}): void {
  // Fall back to appending to the first slice's description if nothing focused.
  const a = active ?? { idx: 0, field: "description" as const };
  const slice = draft.slices[a.idx];
  if (!slice) return;
  const isDesc = a.field === "description";
  const el: HTMLInputElement | HTMLTextAreaElement | null = isDesc
    ? sliceDescRefs.current[a.idx]
    : sliceNoteRefs.current[a.idx];
  const current = isDesc ? slice.description : slice.note;
  const start = el && typeof el.selectionStart === "number" ? el.selectionStart : current.length;
  const end = el && typeof el.selectionEnd === "number" ? el.selectionEnd : current.length;
  const text = current.slice(0, start) + snippet + current.slice(end);
  const next = [...draft.slices];
  next[a.idx] = isDesc ? { ...slice, description: text } : { ...slice, note: text };
  setDraft({ ...draft, slices: next });
  const newCaret = start + snippet.length;
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    try {
      el.setSelectionRange(newCaret, newCaret);
    } catch {
      /* unsupported */
    }
  });
}

function PlaceholderPalette({
  onInsert,
  formatLocaleCode,
  ruleCtx,
}: {
  onInsert: (snippet: string) => void;
  formatLocaleCode?: string;
  ruleCtx?: RuleShape;
}) {
  const { t } = useI18n();
  const fmtLocale = resolveFormatLocale(formatLocaleCode);
  const sampleCtx = React.useMemo(() => {
    const today = new Date();
    let periodFrom = today;
    let periodTo = today;
    if (ruleCtx) {
      try {
        const { from, to } = periodBoundsForDue(ruleCtx, today);
        periodFrom = from;
        periodTo = to;
      } catch {
        /* ignore */
      }
    }
    return {
      date: today,
      dueDate: today,
      periodFrom,
      periodTo,
      runNumber: 3,
      locale: fmtLocale,
    };
  }, [fmtLocale, ruleCtx]);
  const [showFormatHelp, setShowFormatHelp] = React.useState(false);
  return (
    <div className="rounded-md border p-2">
      <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
        {t("recurring.placeholders.title")}
      </div>
      <div className="flex flex-wrap gap-1">
        {describeTokens().map((tok) => (
          <PlaceholderChip key={tok.token} tok={tok} sampleCtx={sampleCtx} onInsert={onInsert} />
        ))}
      </div>
      <button
        type="button"
        onClick={() => setShowFormatHelp((v) => !v)}
        className="mt-2 text-[11px] text-muted-foreground underline-offset-2 hover:underline"
        aria-expanded={showFormatHelp}
      >
        {showFormatHelp ? "▾ " : "▸ "}
        {t("recurring.placeholders.format_help.title")}
      </button>
      {showFormatHelp && (
        <div className="mt-1 whitespace-pre-line rounded border bg-muted/30 p-2 text-[11px] text-muted-foreground">
          {t("recurring.placeholders.format_help.body")}
        </div>
      )}
    </div>
  );
}

function PlaceholderChip({
  tok,
  sampleCtx,
  onInsert,
}: {
  tok: TokenInfo;
  sampleCtx: Parameters<typeof interpolate>[1];
  onInsert: (snippet: string) => void;
}) {
  const snippet = `\${${tok.token}}`;
  const exampleResolved = interpolate(tok.example, sampleCtx);
  return (
    <HoverCard openDelay={200} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          // Prevent the field from losing focus before the click handler runs,
          // so we can read its selection range to insert at the caret.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onInsert(snippet)}
          className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] hover:bg-muted"
        >
          {snippet}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        collisionPadding={12}
        avoidCollisions
        className="w-72 space-y-1 text-xs"
      >
        <div className="font-medium">{snippet}</div>
        <div className="text-muted-foreground">{tok.help}</div>
        <div className="font-mono text-[11px]">
          <span className="text-muted-foreground">e.g. </span>
          <span>{tok.example}</span>
          <span className="text-muted-foreground"> → </span>
          <span>{exampleResolved}</span>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

function PreviewPanel({
  draft,
  formatLocaleCode,
  isNew,
  postedCount,
  pendingCount,
  lastPostedEffOn,
  showBackfillBlock,
  deterministicAuto,
  occurrences,
  actionsEnabled,
  showSaveFirstHint,
  onPostRow,
}: {
  draft: Draft;
  formatLocaleCode?: string;
  isNew: boolean;
  postedCount: number;
  pendingCount: number;
  lastPostedEffOn: string | null;
  showBackfillBlock: boolean;
  deterministicAuto: boolean;
  occurrences: (RecurringOccurrence & { rule: RecurringRule })[];
  actionsEnabled: boolean;
  showSaveFirstHint: boolean;
  onPostRow: (row: {
    occurrence: (RecurringOccurrence & { rule: RecurringRule }) | null;
    due_on: string;
    effective_on: string;
    runNumber: number;
    description: string | null;
    note: string | null;
  }) => void;
}) {
  const { t, locale } = useI18n();
  const today = todayStr();
  // Window: 12 months ahead, and far enough back to always cover starts_on.
  // Default look-back is 3 months; if the user picked a starts_on further in
  // the past (backfill scenario) we extend the window to that date so the
  // preview actually shows the past entries that would be created.
  const fromDate = new Date();
  fromDate.setMonth(fromDate.getMonth() - 3);
  if (draft.starts_on) {
    const startsDate = parseISO(draft.starts_on);
    if (startsDate < fromDate) {
      fromDate.setTime(startsDate.getTime());
    }
  }
  const toDate = new Date();
  toDate.setMonth(toDate.getMonth() + 12);
  const fromISO = fromDate.toISOString().slice(0, 10);
  const toISO = toDate.toISOString().slice(0, 10);

  const shape = draftRuleShape(draft);
  const enabled = !!draft.starts_on;
  const previewQ = useRQuery({
    queryKey: ["preview_recurring", JSON.stringify(shape), fromISO, toISO],
    queryFn: () =>
      previewRecurringRule({
        recurrence_interval: shape.recurrence_interval,
        execution_day_rule: shape.execution_day_rule,
        execution_day_of_month: shape.execution_day_of_month,
        execution_weekend_adjustment: shape.execution_weekend_adjustment,
        period_day_rule: shape.period_day_rule,
        period_day_of_month: shape.period_day_of_month,
        period_offset_months: shape.period_offset_months,
        starts_on: shape.starts_on,
        ends_on: shape.ends_on,
        from: fromISO,
        to: toISO,
      }),
    enabled,
    staleTime: 30_000,
  });

  const rows = React.useMemo(() => previewQ.data ?? [], [previewQ.data]);
  const fmtLocale = resolveFormatLocale(formatLocaleCode);
  // Map real occurrences by due date so each preview row knows its state.
  const occByDue = React.useMemo(() => {
    const m = new Map<string, RecurringOccurrence & { rule: RecurringRule }>();
    for (const o of occurrences) m.set(o.due_on, o);
    return m;
  }, [occurrences]);
  const startsOnDate = draft.starts_on ? parseISO(draft.starts_on) : new Date();
  // Past rows = preview rows scheduled before today. For edits with existing
  // posted history, only count those beyond the last posted occurrence (the
  // "gap"); for fresh/new, count all past rows.
  const pastRows = React.useMemo(() => {
    return rows.filter((r) => {
      if (!r.in_past) return false;
      if (lastPostedEffOn && r.effective_on <= lastPostedEffOn) return false;
      return true;
    });
  }, [rows, lastPostedEffOn]);
  const futureCount = rows.filter((r) => !r.in_past).length;
  const totalAmt = draft.is_variable_amount
    ? Number(draft.estimated_amount) || 0
    : Number(draft.amount) || 0;
  // Will the save trigger actual past auto-posting?
  const willAutoPostPast =
    deterministicAuto &&
    pastRows.length > 0 &&
    ((showBackfillBlock && draft.backfill === "post") ||
      // Edit case: past dates not yet covered by posted rows will become
      // pending occurrences and get auto-posted by process_recurring_rules.
      (!isNew && draft.backfill !== "none"));
  // Stash count on window so save() confirm dialog can pick it up.
  React.useEffect(() => {
    (window as unknown as { __recImpactPastCount?: number }).__recImpactPastCount = pastRows.length;
  }, [pastRows.length]);
  // For split preview, compute slice amounts from the rule total.
  const splitTotal = draft.is_variable_amount
    ? Number(draft.estimated_amount || draft.amount) || 0
    : Number(draft.amount) || 0;
  let sliceAmounts: number[] | null = null;
  if (draft.is_split && splitTotal > 0 && draft.slices.length >= 2) {
    try {
      sliceAmounts = computeSliceAmounts(
        draft.slices.map((s) => ({
          amount: draft.is_variable_amount ? null : Number(s.amount.replace(",", ".")) || 0,
          amount_ratio: draft.is_variable_amount
            ? Number(s.amount_ratio.replace(",", ".")) || 0
            : null,
        })),
        splitTotal,
      );
    } catch {
      sliceAmounts = null;
    }
  }
  return (
    <div className="rounded-md border p-3">
      <div data-tour="rule-preview">
        <div className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
          {t("recurring.preview.title")}
        </div>
        {!enabled || rows.length === 0 ? (
          <div className="text-xs text-muted-foreground">{t("recurring.preview.empty")}</div>
        ) : (
          <div className="max-h-56 overflow-y-auto pr-1">
            <ul className="space-y-1">
              {rows.map((r, i) => {
                const eff = parseISO(r.effective_on);
                const due = parseISO(r.due_on);
                const pf = parseISO(r.period_from);
                const pt = parseISO(r.period_to);
                const ctx = {
                  date: eff,
                  dueDate: due,
                  periodFrom: pf,
                  periodTo: pt,
                  runNumber: i + 1,
                  locale: fmtLocale,
                };
                const resolved = interpolate(draft.description, ctx);
                const resolvedNote = interpolate(draft.note, ctx);
                const occ = occByDue.get(r.due_on) ?? null;
                const status: "posted" | "pending" | "missing" | "future" =
                  occ?.status === "posted"
                    ? "posted"
                    : occ?.status === "pending"
                      ? "pending"
                      : r.in_past
                        ? "missing"
                        : "future";
                const label =
                  status === "posted"
                    ? t("recurring.preview.posted")
                    : status === "pending"
                      ? t("recurring.preview.pending")
                      : status === "missing"
                        ? t("recurring.preview.missing")
                        : t("recurring.preview.future");
                return (
                  <li key={i} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className={r.in_past ? "text-muted-foreground" : ""}>
                        {format(eff, "PP", { locale })}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <Badge
                          variant={status === "missing" ? "destructive" : "outline"}
                          className="text-[10px]"
                        >
                          {label}
                        </Badge>
                        {actionsEnabled && status === "posted" && occ?.transaction_id && (
                          <Button
                            asChild
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            aria-label={t("recurring.preview.open_tx")}
                          >
                            <Link to="/edit/$id" params={{ id: occ.transaction_id }}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Link>
                          </Button>
                        )}
                        {actionsEnabled && (status === "pending" || status === "missing") && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[10px]"
                            onClick={() =>
                              onPostRow({
                                occurrence: occ,
                                due_on: r.due_on,
                                effective_on: r.effective_on,
                                runNumber: i + 1,
                                description: draft.is_split ? null : draft.description || null,
                                note: draft.is_split ? null : draft.note || null,
                              })
                            }
                          >
                            {status === "pending"
                              ? t("recurring.preview.post_now")
                              : t("recurring.preview.create_entry")}
                          </Button>
                        )}
                      </div>
                    </div>
                    {!draft.is_split && resolved && draft.description && (
                      <div
                        className="truncate font-mono text-[11px] text-muted-foreground"
                        title={resolved}
                      >
                        {resolved}
                      </div>
                    )}
                    {!draft.is_split && draft.note.trim() && (
                      <div className="text-[11px] text-muted-foreground">
                        <Markdown>{resolvedNote.trim()}</Markdown>
                      </div>
                    )}
                    {draft.is_split && draft.slices.length > 0 && (
                      <ul className="mt-1 space-y-0.5 border-l border-dashed border-border/60 pl-2">
                        {draft.slices.map((s, si) => {
                          const sResolvedDesc = interpolate(s.description, ctx);
                          const sResolvedNote = interpolate(s.note, ctx);
                          const amt = sliceAmounts ? sliceAmounts[si]?.toFixed(2) : "—";
                          return (
                            <li key={si} className="text-[11px] text-muted-foreground">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate">
                                  {sResolvedDesc || `${t("recurring.split.slice", { n: si + 1 })}`}
                                </span>
                                <span className="tabular-nums">{amt}</span>
                              </div>
                              {s.note.trim() && (
                                <div className="text-[11px]">
                                  <Markdown>{sResolvedNote.trim()}</Markdown>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      {draft.starts_on < today && showBackfillBlock && (
        <div className="mt-2 text-[11px] text-muted-foreground">
          {t("recurring.preview.note_past")}
        </div>
      )}
      {showSaveFirstHint && (
        <div className="mt-2 text-[11px] text-muted-foreground">
          {t("recurring.preview.save_first")}
        </div>
      )}
      <div className="mt-3 rounded-md border bg-muted/30 p-2 text-[11px]">
        <div className="mb-1 font-semibold uppercase text-muted-foreground">
          {t("recurring.impact.title")}
        </div>
        <ul className="space-y-0.5">
          {willAutoPostPast && (
            <li className="text-destructive">
              {t("recurring.impact.auto_post_past", {
                n: pastRows.length,
                sum: (totalAmt * pastRows.length).toFixed(2),
              })}
            </li>
          )}
          {!willAutoPostPast && pastRows.length > 0 && draft.backfill === "pending" && (
            <li>{t("recurring.impact.pending_past", { n: pastRows.length })}</li>
          )}
          {!willAutoPostPast &&
            pastRows.length > 0 &&
            draft.backfill === "none" &&
            showBackfillBlock && (
              <li className="text-muted-foreground">
                {t("recurring.impact.skipped_past", { n: pastRows.length })}
              </li>
            )}
          <li className="text-muted-foreground">
            {t("recurring.impact.future", { n: futureCount })}
          </li>
          {!isNew && (
            <li className="text-muted-foreground">
              {t("recurring.impact.regenerated", { pending: pendingCount, posted: postedCount })}
            </li>
          )}
          {draft.is_split && draft.slices.length >= 2 && (
            <li className="text-muted-foreground">
              {t("recurring.impact.split_note", { k: draft.slices.length })}
            </li>
          )}
          {(draft.is_variable_amount || draft.is_variable_date) && (
            <li className="text-muted-foreground">{t("recurring.impact.variable_note")}</li>
          )}
          {pastRows.length === 0 && isNew && (
            <li className="text-muted-foreground">{t("recurring.impact.no_change")}</li>
          )}
        </ul>
      </div>
    </div>
  );
}

/** Month offsets offered for the first period: two years back, one ahead, and the current value. */
function periodOffsetChoices(current: number): number[] {
  const lo = Math.min(-24, current);
  const hi = Math.max(12, current);
  return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
}

/** "Jul 2026 – Sep 2026": the months the first payment reports with this offset. */
function firstPeriodLabel(draft: Draft, offsetMonths: number, locale: Locale): string {
  const start = parseISODate(draft.starts_on || todayStr());
  const from = new Date(start.getFullYear(), start.getMonth() + offsetMonths, 1);
  const to = new Date(
    from.getFullYear(),
    from.getMonth() + Math.max(1, draft.recurrence_interval) - 1,
    1,
  );
  const f = (d: Date) => format(d, "MMM yyyy", { locale }).replace(".", "");
  return draft.recurrence_interval <= 1 ? f(from) : `${f(from)} – ${f(to)}`;
}

/** Build a v2 RuleShape from the in-progress draft, for TS-side preview. */
function draftRuleShape(draft: Draft): RuleShape {
  return {
    starts_on: draft.starts_on,
    ends_on: draft.ends_on || null,
    recurrence_interval: draft.recurrence_interval,
    execution_day_rule: draft.execution_day_rule,
    execution_day_of_month:
      draft.execution_day_rule === "FixedDay" ? Number(draft.execution_day_of_month) || 1 : null,
    execution_weekend_adjustment: draft.execution_weekend_adjustment,
    period_day_rule: draft.period_day_rule,
    period_day_of_month:
      draft.period_day_rule === "FixedDay" ? Number(draft.period_day_of_month) || 1 : null,
    period_offset_months: draft.period_offset_months,
  };
}
