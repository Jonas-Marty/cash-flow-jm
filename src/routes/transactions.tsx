import { formatAmountInput } from "@/lib/amountInput";
import * as React from "react";
import { createFileRoute, Link, useNavigate, stripSearchParams } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import * as z from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { format, startOfMonth, endOfMonth, subMonths, subDays, startOfYear } from "date-fns";
import {
  Trash2,
  ChevronDown,
  X,
  LayoutList,
  Table as TableIcon,
  Tag,
  TagsIcon,
  FolderTree,
  Link2,
  SlidersHorizontal,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/i18n";
import {
  fetchAccounts,
  fetchCategories,
  fetchSettings,
  fetchTransactions,
  fetchTransactionTags,
  fetchRecurringRules,
  fetchReimbursementLinks,
  bulkSetCategory,
  bulkAddTags,
  bulkRemoveTags,
  bulkDeleteTransactions,
  parseTagInput,
  type TxType,
  type Transaction,
  type BulkResult,
} from "@/lib/finance";
import { MultiSelectCombobox, type MSCOption } from "@/components/MultiSelectCombobox";
import { DatePicker } from "@/components/DatePicker";
import { EntityVisual } from "@/components/EntityVisual";
import { TransactionTable } from "@/components/transactions/TransactionTable";
import {
  CardRow,
  SplitGroupRow,
  type LinkSummary,
  type ReimbBook,
  type RowContext,
  type StatementRef,
} from "@/components/transactions/rows";
import { useIsDesktop, useMediaQuery } from "@/hooks/use-media-query";
import { useProgressiveCount } from "@/hooks/use-progressive-count";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { statementName } from "@/lib/statementName";
import { buildCardUnits, groupUnitsByDate, rangeIds } from "@/lib/transactionsView";
import { SelectionSums, TransactionsSum } from "@/components/transactions/TransactionsSum";
import { SearchBox } from "@/components/transactions/SearchBox";
import { tokenize, normalize, parseLooseNumber } from "@/lib/highlight";
import { matchesAmount, type AmountOp } from "@/lib/amountFilter";
import {
  fetchTransactionLinks,
  fetchTransactionLinkMembers,
  attachTransactionsToLink,
  createTransactionLink,
  linkConvertedTotal,
  linkTotals,
} from "@/lib/links";
import { TransactionLinkSheet } from "@/components/TransactionLinkSheet";
import { LocationPeekDialog } from "@/components/LocationPeekDialog";
import type { TxLocation } from "@/lib/location";

const SORT_VALUES = ["date_desc", "date_asc", "created_desc", "amount_desc", "amount_asc"] as const;
const OP_VALUES = ["any", "lt", "lte", "eq", "gte", "gt", "around"] as const;
const REIMB_VALUES = ["any", "open", "settled", "written_off", "cancelled", "all"] as const;
const TYPE_VALUES = ["expense", "income", "transfer"] as const;

const stringArray = fallback(z.array(z.string()), []).default([]);

const searchSchema = z.object({
  q: fallback(z.string(), "").default(""),
  types: fallback(z.array(z.enum(TYPE_VALUES)), []).default([]),
  accts: stringArray,
  cats: stringArray,
  tags: stringArray,
  rules: stringArray,
  from: fallback(z.string(), "").default(""),
  to: fallback(z.string(), "").default(""),
  op: fallback(z.enum(OP_VALUES), "any").default("any"),
  val: fallback(z.string(), "").default(""),
  tol: fallback(z.number(), 0.15).default(0.15),
  sort: fallback(z.enum(SORT_VALUES), "date_desc").default("date_desc"),
  reimb: fallback(z.enum(REIMB_VALUES), "any").default("any"),
  /** "cards" | "table"; empty = the device default (table on desktop). */
  view: fallback(z.string(), "").default(""),
});

const SEARCH_DEFAULTS = {
  q: "",
  types: [] as TxType[],
  accts: [] as string[],
  cats: [] as string[],
  tags: [] as string[],
  rules: [] as string[],
  from: "",
  to: "",
  op: "any" as AmountOp,
  val: "",
  tol: 0.15,
  sort: "date_desc" as SortKey,
  reimb: "any" as (typeof REIMB_VALUES)[number],
  view: "",
};

export const Route = createFileRoute("/transactions")({
  validateSearch: zodValidator(searchSchema),
  search: { middlewares: [stripSearchParams(SEARCH_DEFAULTS)] },
  component: TransactionsPage,
});

type SortKey = (typeof SORT_VALUES)[number];

const NO_CATEGORY = "__none__";

/** Freshness of the page's large lists (all transactions, tags, links, statement refs). */
const HEAVY_STALE_MS = 5 * 60_000;

const NO_STATEMENT_REFS: Record<string, StatementRef> = {};

function TransactionsPage() {
  const { t: tr, locale, lang } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate({ from: "/transactions" });
  const s = Route.useSearch();
  const patchSearch = React.useCallback(
    (patch: Partial<typeof SEARCH_DEFAULTS>) => {
      navigate({
        search: ((prev: typeof SEARCH_DEFAULTS) => ({ ...prev, ...patch })) as never,
        replace: true,
      });
    },
    [navigate],
  );
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const accountsQ = useQuery({ queryKey: ["accounts"], queryFn: fetchAccounts });
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: fetchCategories });
  // The full lists are big; every mutation invalidates them explicitly, so a
  // refetch on each return to the tab (the 10 s default) only re-downloads them.
  const txQ = useQuery({
    queryKey: ["transactions", "all"],
    queryFn: () => fetchTransactions(),
    staleTime: HEAVY_STALE_MS,
  });
  const tagsQ = useQuery({
    queryKey: ["transaction_tags"],
    queryFn: fetchTransactionTags,
    staleTime: HEAVY_STALE_MS,
  });
  const rulesQ = useQuery({ queryKey: ["recurring_rules"], queryFn: fetchRecurringRules });
  const reimbLinksQ = useQuery({
    queryKey: ["reimbursement_links"],
    queryFn: fetchReimbursementLinks,
  });
  const linksQ = useQuery({ queryKey: ["transaction_links"], queryFn: fetchTransactionLinks });
  const linkMembersQ = useQuery({
    queryKey: ["transaction_link_members"],
    queryFn: fetchTransactionLinkMembers,
    staleTime: HEAVY_STALE_MS,
  });
  // A plain object, not a Map: React Query can then keep the previous value
  // when a refetch brings nothing new, and nothing re-renders.
  const stmtRefsQ = useQuery({
    queryKey: ["statement_refs"],
    staleTime: HEAVY_STALE_MS,
    queryFn: async (): Promise<Record<string, StatementRef>> => {
      const { data, error } = await supabase
        .from("statement_import_lines")
        .select(
          "matched_transaction_id, line_no, statement_imports!inner(id, name, file_name, file_source)",
        )
        .not("matched_transaction_id", "is", null);
      if (error) throw error;
      const m: Record<string, StatementRef> = {};
      for (const r of data ?? []) {
        const imp = r.statement_imports;
        if (!imp || m[r.matched_transaction_id]) continue;
        m[r.matched_transaction_id] = {
          importId: imp.id,
          name: statementName(imp),
          hasDoc: imp.file_source !== "none",
        };
      }
      return m;
    },
  });
  const linkById = React.useMemo(
    () => new Map((linksQ.data ?? []).map((l) => [l.id, l])),
    [linksQ.data],
  );
  const [openLinkId, setOpenLinkId] = React.useState<string | null>(null);
  const [peekLoc, setPeekLoc] = React.useState<TxLocation | null>(null);

  const symbol = settingsQ.data?.currency_symbol ?? "CHF";
  const dateFmt = settingsQ.data?.date_format;
  const accountById = React.useMemo(
    () => new Map((accountsQ.data ?? []).map((a) => [a.id, a])),
    [accountsQ.data],
  );
  const categoryById = React.useMemo(
    () => new Map((categoriesQ.data ?? []).map((c) => [c.id, c])),
    [categoriesQ.data],
  );
  const ruleById = React.useMemo(
    () => new Map((rulesQ.data ?? []).map((r) => [r.id, r])),
    [rulesQ.data],
  );

  // What the table's 🔗 marker shows: per transaction, its link with the
  // member count and total (computed once per data change, not per row).
  const linkSummaryByTx = React.useMemo(() => {
    const out = new Map<string, LinkSummary>();
    if (!linksQ.data || !linkMembersQ.data || !txQ.data) return out;
    const txById = new Map(txQ.data.map((t) => [t.id, t]));
    const membersByLink = new Map<string, Transaction[]>();
    for (const m of linkMembersQ.data) {
      const tx = txById.get(m.transaction_id);
      if (!tx) continue;
      const arr = membersByLink.get(m.link_id) ?? [];
      arr.push(tx);
      membersByLink.set(m.link_id, arr);
    }
    const fallback = settingsQ.data?.currency_symbol ?? "CHF";
    const main = settingsQ.data?.currency_code ?? "CHF";
    for (const [linkId, members] of membersByLink) {
      const link = linkById.get(linkId);
      if (!link) continue;
      const sum = linkConvertedTotal(
        members,
        (id) => (accountById.get(id)?.currency_code ?? main) !== main,
      );
      const summary: LinkSummary = {
        id: link.id,
        title: link.title,
        kind: link.kind,
        note: link.note,
        count: members.length,
        totals: linkTotals(members, (id) => accountById.get(id)?.currency_symbol ?? fallback),
        converted: typeof sum === "number" ? { code: main, symbol: fallback, sum } : null,
      };
      for (const tx of members) out.set(tx.id, summary);
    }
    return out;
  }, [linksQ.data, linkMembersQ.data, txQ.data, linkById, accountById, settingsQ.data]);
  const tagsByTx = React.useMemo(() => {
    const m = new Map<string, string[]>();
    (tagsQ.data ?? []).forEach((r) => {
      const arr = m.get(r.transaction_id) ?? [];
      arr.push(r.tag);
      m.set(r.transaction_id, arr);
    });
    return m;
  }, [tagsQ.data]);

  // Sum of amounts per split_group_id, so amount filters/search/highlight
  // can match the group total in addition to individual leg amounts.
  const splitGroupTotals = React.useMemo(() => {
    const m = new Map<string, number>();
    (txQ.data ?? []).forEach((t) => {
      if (!t.split_group_id) return;
      m.set(t.split_group_id, (m.get(t.split_group_id) ?? 0) + Number(t.amount));
    });
    return m;
  }, [txQ.data]);

  // ----- Filter state lives in URL search params (see Route.validateSearch) -----
  const filterTypes = s.types as TxType[];
  const filterAccounts = s.accts as string[];
  const filterCategories = s.cats as string[];
  const filterTags = s.tags as string[];
  const filterRules = s.rules as string[];
  const search = s.q as string;
  const from = s.from ? new Date(`${s.from}T00:00:00`) : null;
  const to = s.to ? new Date(`${s.to}T00:00:00`) : null;
  const amountOp = s.op as AmountOp;
  const amountVal = s.val;
  const tolerance = s.tol;
  const sort = s.sort as SortKey;
  const filterReimb = s.reimb;

  const setFilterTypes = (v: TxType[]) => patchSearch({ types: v });
  const setFilterAccounts = (v: string[]) => patchSearch({ accts: v });
  const setFilterCategories = (v: string[]) => patchSearch({ cats: v });
  const setFilterTags = (v: string[]) => patchSearch({ tags: v });
  const setFilterRules = (v: string[]) => patchSearch({ rules: v });
  // Typing stays inside <SearchBox>; it commits here after a pause.
  const commitSearch = React.useCallback((v: string) => patchSearch({ q: v }), [patchSearch]);
  const setFrom = (d: Date | null) => patchSearch({ from: d ? format(d, "yyyy-MM-dd") : "" });
  const setTo = (d: Date | null) => patchSearch({ to: d ? format(d, "yyyy-MM-dd") : "" });
  const setAmountOp = (v: AmountOp) => patchSearch({ op: v });
  const setAmountVal = (v: string) => patchSearch({ val: v });
  const setTolerance = (v: number) => patchSearch({ tol: v });
  const setSort = (v: SortKey) => patchSearch({ sort: v });
  const setFilterReimb = (v: typeof filterReimb) => patchSearch({ reimb: v });
  // Desktop defaults to the table, phones to cards; a choice made with the
  // switch is kept in the URL and wins.
  const isDesktop = useIsDesktop();
  const view: "cards" | "table" =
    s.view === "table" || s.view === "cards" ? s.view : isDesktop ? "table" : "cards";
  const setView = (v: "cards" | "table") => patchSearch({ view: v });
  // Collapsed by default: search, view switch and active-filter pills stay visible.
  const [filtersOpen, setFiltersOpen] = React.useState(false);

  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      const inField =
        tgt &&
        (tgt.tagName === "INPUT" ||
          tgt.tagName === "TEXTAREA" ||
          (tgt as HTMLElement).isContentEditable);
      if (e.key === "/" && !inField) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const allTags = React.useMemo(() => {
    const s = new Set<string>();
    (tagsQ.data ?? []).forEach((r) => s.add(r.tag));
    return Array.from(s).sort();
  }, [tagsQ.data]);

  // ----- Search tokens -----
  const tokens = React.useMemo(() => tokenize(search), [search]);
  const numericTokens = React.useMemo(
    () => tokens.map((t) => parseLooseNumber(t)).filter((n): n is number => n != null),
    [tokens],
  );

  // The normalised text each transaction is searched in. Built once per data
  // change instead of on every keystroke for every transaction.
  const searching = tokens.length > 0;
  const searchIndex = React.useMemo(() => {
    const m = new Map<string, { haystack: string; amtAbs: number; groupAbs: number | null }>();
    if (!searching) return m;
    const nf = new Intl.NumberFormat(lang === "de" ? "de-CH" : "en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    for (const t of txQ.data ?? []) {
      const desc = t.description ?? "";
      const note = t.note ?? "";
      const cat = t.category_id ? (categoryById.get(t.category_id)?.name ?? "") : "";
      const src = accountById.get(t.source_account_id)?.name ?? "";
      const dst = t.destination_account_id
        ? (accountById.get(t.destination_account_id)?.name ?? "")
        : "";
      const tags = tagsByTx.get(t.id) ?? [];
      const amtAbs = Math.abs(Number(t.amount));
      const groupAbs = t.split_group_id
        ? Math.abs(splitGroupTotals.get(t.split_group_id) ?? 0)
        : null;
      const amtStrs = [amtAbs.toFixed(2), String(Math.round(amtAbs)), nf.format(amtAbs)];
      if (groupAbs != null)
        amtStrs.push(groupAbs.toFixed(2), String(Math.round(groupAbs)), nf.format(groupAbs));
      const haystack = normalize(
        [desc, note, cat, src, dst, tags.join(" "), amtStrs.join(" ")].join("  "),
      );
      m.set(t.id, { haystack, amtAbs, groupAbs });
    }
    return m;
  }, [searching, txQ.data, categoryById, accountById, tagsByTx, splitGroupTotals, lang]);
  const normTokens = React.useMemo(
    () => tokens.map((tok) => ({ n: normalize(tok), num: parseLooseNumber(tok) })),
    [tokens],
  );

  const matchesSearch = (t: Transaction) => {
    if (normTokens.length === 0) return true;
    const entry = searchIndex.get(t.id);
    if (!entry) return false;
    const { haystack, amtAbs, groupAbs } = entry;
    return normTokens.every(({ n: ntok, num }) => {
      if (haystack.includes(ntok)) return true;
      if (num != null) {
        const target = Math.abs(num);
        if (Math.abs(amtAbs - target) < 0.005) return true;
        if (groupAbs != null && Math.abs(groupAbs - target) < 0.005) return true;
      }
      return false;
    });
  };

  const fromStr = from ? format(from, "yyyy-MM-dd") : "";
  const toStr = to ? format(to, "yyyy-MM-dd") : "";
  const amountTarget = amountOp === "any" ? null : parseLooseNumber(amountVal);

  const filtered = React.useMemo(() => {
    return (txQ.data ?? []).filter((t) => {
      if (filterTypes.length && !filterTypes.includes(t.type)) return false;
      if (filterAccounts.length) {
        const hit =
          filterAccounts.includes(t.source_account_id) ||
          (t.destination_account_id != null && filterAccounts.includes(t.destination_account_id));
        if (!hit) return false;
      }
      if (filterCategories.length) {
        const wantNone = filterCategories.includes(NO_CATEGORY);
        const ids = filterCategories.filter((x) => x !== NO_CATEGORY);
        const hit =
          (wantNone && !t.category_id) || (t.category_id != null && ids.includes(t.category_id));
        if (!hit) return false;
      }
      if (filterTags.length) {
        const txTags = tagsByTx.get(t.id) ?? [];
        if (!filterTags.some((tg) => txTags.includes(tg))) return false;
      }
      if (filterRules.length && !(t.recurring_rule_id && filterRules.includes(t.recurring_rule_id)))
        return false;
      if (filterReimb !== "any") {
        if (!t.is_reimbursable) return false;
        if (filterReimb !== "all" && t.reimbursable_status !== filterReimb) return false;
      }
      if (fromStr && t.occurred_on < fromStr) return false;
      if (toStr && t.occurred_on > toStr) return false;
      if (amountOp !== "any" && amountTarget != null) {
        const ownMatch = matchesAmount(Number(t.amount), amountOp, amountTarget, tolerance);
        const groupTotal = t.split_group_id ? splitGroupTotals.get(t.split_group_id) : undefined;
        const groupMatch =
          groupTotal != null && matchesAmount(groupTotal, amountOp, amountTarget, tolerance);
        if (!ownMatch && !groupMatch) return false;
      }
      if (!matchesSearch(t)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    txQ.data,
    filterTypes,
    filterAccounts,
    filterCategories,
    filterTags,
    filterRules,
    filterReimb,
    fromStr,
    toStr,
    amountOp,
    amountTarget,
    tolerance,
    normTokens,
    searchIndex,
    tagsByTx,
    splitGroupTotals,
  ]);

  const sorted = React.useMemo(() => {
    const arr = filtered.slice();
    switch (sort) {
      case "date_asc":
        arr.sort((a, b) =>
          a.occurred_on < b.occurred_on ? -1 : a.occurred_on > b.occurred_on ? 1 : 0,
        );
        break;
      case "created_desc":
        arr.sort((a, b) => b.created_at.localeCompare(a.created_at));
        break;
      case "amount_desc":
        arr.sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)));
        break;
      case "amount_asc":
        arr.sort((a, b) => Math.abs(Number(a.amount)) - Math.abs(Number(b.amount)));
        break;
      default:
        arr.sort((a, b) =>
          a.occurred_on > b.occurred_on ? -1 : a.occurred_on < b.occurred_on ? 1 : 0,
        );
    }
    return arr;
  }, [filtered, sort]);

  // ----- Bulk selection -----
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkAction, setBulkAction] = React.useState<
    null | "category" | "add_tags" | "remove_tags" | "delete" | "link"
  >(null);
  const [bulkLinkId, setBulkLinkId] = React.useState<string>("");
  const [bulkLinkTitle, setBulkLinkTitle] = React.useState("");
  const [bulkCategory, setBulkCategory] = React.useState<string>(NO_CATEGORY);
  const [bulkTagInput, setBulkTagInput] = React.useState("");
  const [bulkRemoveSel, setBulkRemoveSel] = React.useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = React.useState(false);

  // Drop selections that no longer match the current filters.
  React.useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(sorted.map((t) => t.id));
      const next = new Set(Array.from(prev).filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [sorted]);

  const selectedTxs = React.useMemo(
    () => sorted.filter((t) => selected.has(t.id)),
    [sorted, selected],
  );
  // Shift on a checkbox extends from the last clicked row, as in a spreadsheet.
  // Refs, so the row callbacks stay the same function and no row re-renders.
  const shiftHeld = React.useRef(false);
  const lastClicked = React.useRef<string | null>(null);
  const rowOrder = React.useRef<string[]>([]);
  const toggleSelectMany = React.useCallback((clicked: string[], checked: boolean) => {
    const ids = shiftHeld.current
      ? rangeIds(rowOrder.current, lastClicked.current, clicked)
      : clicked;
    lastClicked.current = clicked[0] ?? null;
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
      return next;
    });
  }, []);
  const toggleSelect = React.useCallback(
    (id: string, checked: boolean) => toggleSelectMany([id], checked),
    [toggleSelectMany],
  );
  const listHandlers = {
    onClickCapture: (e: React.MouseEvent) => {
      shiftHeld.current = e.shiftKey;
    },
    // Without this, Shift + click also marks the text between the two rows.
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (e.shiftKey && (e.target as Element).closest('[role="checkbox"]')) e.preventDefault();
    },
  };
  const toggleSelectAll = (checked: boolean) =>
    setSelected(checked ? new Set(sorted.map((t) => t.id)) : new Set());
  const clearSelection = () => {
    lastClicked.current = null;
    setSelected(new Set());
  };

  const selectedTagPool = React.useMemo(() => {
    const s2 = new Set<string>();
    selectedTxs.forEach((t) => (tagsByTx.get(t.id) ?? []).forEach((tg) => s2.add(tg)));
    return Array.from(s2).sort();
  }, [selectedTxs, tagsByTx]);

  const finishBulk = (res: BulkResult) => {
    if (res.errors.length > 0) {
      toast.error(tr("tx.bulk.partial", { n: res.updated, e: res.errors.length }));
    } else {
      toast.success(tr("tx.bulk.done", { n: res.updated, s: res.skipped }));
    }
    setBulkAction(null);
    setBulkTagInput("");
    setBulkRemoveSel([]);
    clearSelection();
    qc.invalidateQueries();
  };

  const runBulk = async (fn: () => Promise<BulkResult>) => {
    setBulkBusy(true);
    try {
      finishBulk(await fn());
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkLink = async () => {
    setBulkBusy(true);
    try {
      let linkId = bulkLinkId;
      if (bulkLinkTitle.trim()) {
        const created = await createTransactionLink({ title: bulkLinkTitle.trim() });
        linkId = created.id;
      }
      if (!linkId) return;
      const n = await attachTransactionsToLink(
        selectedTxs.map((t) => t.id),
        linkId,
      );
      toast.success(tr("tx.bulk.link.done", { n }));
      setBulkAction(null);
      setBulkLinkId("");
      setBulkLinkTitle("");
      clearSelection();
      qc.invalidateQueries();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const reimbursementIds = React.useMemo(
    () => new Set((reimbLinksQ.data ?? []).map((l) => l.settling_transaction_id)),
    [reimbLinksQ.data],
  );
  // Both sides of every reimbursement link, for the chips that open them.
  const reimbBook = React.useMemo<ReimbBook>(() => {
    const bySettler = new Map<string, { id: string; amount: number }[]>();
    const byOriginal = new Map<string, { id: string; amount: number }[]>();
    for (const l of reimbLinksQ.data ?? []) {
      const a = Number(l.amount);
      const s1 = bySettler.get(l.settling_transaction_id) ?? [];
      s1.push({ id: l.original_transaction_id, amount: a });
      bySettler.set(l.settling_transaction_id, s1);
      const o1 = byOriginal.get(l.original_transaction_id) ?? [];
      o1.push({ id: l.settling_transaction_id, amount: a });
      byOriginal.set(l.original_transaction_id, o1);
    }
    const txById = new Map((txQ.data ?? []).map((t) => [t.id, t]));
    return { bySettler, byOriginal, txById };
  }, [reimbLinksQ.data, txQ.data]);

  // Deleting a booking on a closed scope reopens it in the database; say so.
  const noticeReopenedScope = (categoryIds: (string | null | undefined)[]) => {
    for (const id of new Set(categoryIds)) {
      const c = id ? categoryById.get(id) : undefined;
      if (c?.is_scope && c.closed_at) toast.info(tr("toast.scope_reopened", { name: c.name }));
    }
  };

  const del = useStableCallback(async (id: string) => {
    if (!confirm(tr("confirm.delete_transaction"))) return;
    const { data: gone, error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", id)
      .select("category_id");
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(tr("toast.deleted"));
    noticeReopenedScope((gone ?? []).map((r) => r.category_id));
    qc.invalidateQueries();
  });

  const delGroup = useStableCallback(async (groupId: string) => {
    if (!confirm(tr("confirm.delete_transaction"))) return;
    const { data: gone, error } = await supabase
      .from("transactions")
      .delete()
      .eq("split_group_id", groupId)
      .select("category_id");
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(tr("toast.deleted"));
    noticeReopenedScope((gone ?? []).map((r) => r.category_id));
    qc.invalidateQueries();
  });

  const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>({});
  const toggleGroup = React.useCallback(
    (gid: string) => setOpenGroups((p) => ({ ...p, [gid]: !p[gid] })),
    [],
  );

  // ----- Dropdown options -----
  const typeOptions: MSCOption[] = [
    { value: "expense", label: tr("add.expense") },
    { value: "income", label: tr("add.income") },
    { value: "transfer", label: tr("add.transfer") },
  ];
  const accountOptions: MSCOption[] = (accountsQ.data ?? []).map((a) => ({
    value: a.id,
    label: a.name,
    visual: <EntityVisual entity={a} size="xs" />,
  }));
  const categoryOptions: MSCOption[] = [
    {
      value: NO_CATEGORY,
      label: `— ${tr("add.split.no_category")} —`,
      keywords: "none uncategorized",
    },
    ...(categoriesQ.data ?? []).map((c) => ({
      value: c.id,
      label: c.name,
      visual: <EntityVisual entity={c} size="xs" />,
    })),
  ];
  const tagOptions: MSCOption[] = allTags.map((t) => ({
    value: t,
    label: `#${t}`,
    keywords: t,
  }));
  // Archived rules stay listed: their posted transactions are still here.
  const ruleOptions: MSCOption[] = (rulesQ.data ?? []).map((r) => ({
    value: r.id,
    label: r.archived ? `${r.name} (${tr("recurring.section_archived")})` : r.name,
    keywords: r.name,
  }));

  // ----- Quick range presets -----
  const setRange = (preset: "this_month" | "last_month" | "last_7" | "last_30" | "this_year") => {
    const now = new Date();
    let f: Date, t: Date;
    if (preset === "this_month") {
      f = startOfMonth(now);
      t = endOfMonth(now);
    } else if (preset === "last_month") {
      const lm = subMonths(now, 1);
      f = startOfMonth(lm);
      t = endOfMonth(lm);
    } else if (preset === "last_7") {
      f = subDays(now, 7);
      t = now;
    } else if (preset === "last_30") {
      f = subDays(now, 30);
      t = now;
    } else {
      f = startOfYear(now);
      t = now;
    }
    patchSearch({ from: format(f, "yyyy-MM-dd"), to: format(t, "yyyy-MM-dd") });
  };

  // Layout is a display preference, not a filter, so it survives a reset.
  const clearAll = () => {
    navigate({ search: (s.view ? { view: s.view } : {}) as never, replace: true });
  };

  // Filters that live in the collapsible panel (everything but the search box).
  const hiddenFilterCount =
    filterTypes.length +
    filterAccounts.length +
    filterCategories.length +
    filterTags.length +
    filterRules.length +
    (fromStr ? 1 : 0) +
    (toStr ? 1 : 0) +
    (amountOp !== "any" && amountTarget != null ? 1 : 0) +
    (filterReimb !== "any" ? 1 : 0);
  const activeFilterCount = hiddenFilterCount + (search.trim() ? 1 : 0);

  // Did-you-mean hint: numeric search with no exact-match results
  const showAroundHint =
    filtered.length === 0 &&
    tokens.length === 1 &&
    numericTokens.length === 1 &&
    amountOp === "any";

  // amount-match flag for highlighting
  const amountMatchedFor = React.useCallback(
    (amt: number): boolean => {
      if (
        amountOp !== "any" &&
        amountTarget != null &&
        matchesAmount(amt, amountOp, amountTarget, tolerance)
      )
        return true;
      if (numericTokens.length > 0) {
        const a = Math.abs(amt);
        return numericTokens.some((n) => Math.abs(a - Math.abs(n)) < 0.005);
      }
      return false;
    },
    [amountOp, amountTarget, tolerance, numericTokens],
  );

  // ----- Rows: shared context, window -----
  const isSm = useMediaQuery("(min-width: 640px)");
  // Keyed by content: the search object may be a new one on unrelated renders,
  // and a new `backSearch` would re-render every row.
  const windowKey = JSON.stringify(s);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const backSearch = React.useMemo(() => s as Record<string, unknown>, [windowKey]);
  const rowCtx = React.useMemo<RowContext>(
    () => ({
      accountById,
      categoryById,
      tagsByTx,
      reimbursementIds,
      reimb: reimbBook,
      stmtRefs: stmtRefsQ.data ?? NO_STATEMENT_REFS,
      linkByTx: linkSummaryByTx,
      ruleById,
      tokens,
      amountMatched: amountMatchedFor,
      symbol,
      showDate: sort !== "date_desc" && sort !== "date_asc",
      dateFmt: dateFmt || "dd.MM.yyyy",
      locale,
      tr,
      backSearch,
      isSm,
      today: new Date().toISOString().slice(0, 10),
      onToggle: toggleSelect,
      onToggleMany: toggleSelectMany,
      onDelete: del,
      onDeleteGroup: delGroup,
      onOpenLink: setOpenLinkId,
      onPeekLocation: setPeekLoc,
      onToggleGroup: toggleGroup,
    }),
    [
      accountById,
      categoryById,
      tagsByTx,
      reimbursementIds,
      reimbBook,
      stmtRefsQ.data,
      linkSummaryByTx,
      ruleById,
      tokens,
      amountMatchedFor,
      symbol,
      sort,
      dateFmt,
      locale,
      tr,
      backSearch,
      isSm,
      toggleSelect,
      toggleSelectMany,
      del,
      delGroup,
      toggleGroup,
    ],
  );

  // Only a window of rows is in the DOM; it grows while scrolling and starts
  // over when the filters, sort, search or view change.
  const cardUnits = React.useMemo(() => buildCardUnits(sorted), [sorted]);
  // The order on screen: the cards keep the legs of a split group together.
  React.useEffect(() => {
    rowOrder.current =
      view === "table"
        ? sorted.map((t) => t.id)
        : cardUnits.flatMap((u) => (u.kind === "single" ? [u.tx.id] : u.txs.map((t) => t.id)));
  }, [view, sorted, cardUnits]);
  const win = useProgressiveCount({
    total: view === "table" ? sorted.length : cardUnits.length,
    resetKey: windowKey,
  });
  const tableRows = React.useMemo(() => sorted.slice(0, win.count), [sorted, win.count]);
  const cardSections = React.useMemo(
    () =>
      groupUnitsByDate(cardUnits.slice(0, win.count), sort === "date_desc" || sort === "date_asc"),
    [cardUnits, win.count, sort],
  );
  const showMoreFooter = win.hasMore ? (
    <div ref={win.sentinelRef} className="flex justify-center py-4">
      <Button type="button" variant="outline" size="sm" onClick={win.showMore}>
        {tr("tx.show_more", { n: win.remaining })}
      </Button>
    </div>
  ) : null;

  return (
    <AppShell wide={view === "table"}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">{tr("tx.title")}</h1>

        <Card>
          <CardContent className="space-y-3 py-4">
            <SearchBox
              ref={searchRef}
              value={search}
              onCommit={commitSearch}
              placeholder={tr("tx.search_placeholder")}
            />

            {/* Always visible: filter toggle, layout switch, result count, reset. */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setFiltersOpen((o) => !o)}
                aria-expanded={filtersOpen}
                aria-controls="tx-filters"
              >
                <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
                {tr("tx.filters")}
                {hiddenFilterCount > 0 && (
                  <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                    {hiddenFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    "ml-1 h-3.5 w-3.5 transition-transform",
                    filtersOpen && "rotate-180",
                  )}
                />
              </Button>
              <div
                className="inline-flex rounded-md border border-border p-0.5"
                role="group"
                aria-label={tr("tx.view.label")}
              >
                <button
                  type="button"
                  onClick={() => setView("cards")}
                  aria-pressed={view === "cards"}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-2 py-1 text-xs",
                    view === "cards"
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <LayoutList className="h-3.5 w-3.5" /> {tr("tx.view.cards")}
                </button>
                <button
                  type="button"
                  onClick={() => setView("table")}
                  aria-pressed={view === "table"}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-2 py-1 text-xs",
                    view === "table"
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <TableIcon className="h-3.5 w-3.5" /> {tr("tx.view.table")}
                </button>
              </div>
              <span className="text-xs text-muted-foreground">
                {tr("tx.results_count", { n: filtered.length })}
              </span>
              <TransactionsSum
                txs={filtered}
                accountById={accountById}
                settings={settingsQ.data}
                className="text-xs"
              />
              {activeFilterCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-8"
                  onClick={clearAll}
                >
                  <X className="mr-1 h-3.5 w-3.5" /> {tr("tx.clear_all")}
                </Button>
              )}
            </div>

            {filtersOpen && (
              <div id="tx-filters" className="space-y-3">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <MultiSelectCombobox
                    options={typeOptions}
                    value={filterTypes}
                    onChange={(v) => setFilterTypes(v as TxType[])}
                    placeholder={tr("tx.all_types")}
                    searchPlaceholder={tr("msc.search")}
                    emptyText={tr("msc.empty")}
                    selectedLabel={(n) => tr("msc.n_selected", { n })}
                  />
                  <MultiSelectCombobox
                    options={accountOptions}
                    value={filterAccounts}
                    onChange={setFilterAccounts}
                    placeholder={tr("tx.all_accounts")}
                    searchPlaceholder={tr("msc.search")}
                    emptyText={tr("msc.empty")}
                    selectedLabel={(n) => tr("msc.n_selected", { n })}
                  />
                  <MultiSelectCombobox
                    options={categoryOptions}
                    value={filterCategories}
                    onChange={setFilterCategories}
                    placeholder={tr("tx.all_categories")}
                    searchPlaceholder={tr("msc.search")}
                    emptyText={tr("msc.empty")}
                    selectedLabel={(n) => tr("msc.n_selected", { n })}
                  />
                  <MultiSelectCombobox
                    options={tagOptions}
                    value={filterTags}
                    onChange={setFilterTags}
                    placeholder={tr("tx.all_tags")}
                    searchPlaceholder={tr("msc.search")}
                    emptyText={tr("msc.empty")}
                    selectedLabel={(n) => tr("msc.n_selected", { n })}
                  />
                  <MultiSelectCombobox
                    options={ruleOptions}
                    value={filterRules}
                    onChange={setFilterRules}
                    placeholder={tr("tx.all_rules")}
                    searchPlaceholder={tr("msc.search")}
                    emptyText={tr("msc.empty")}
                    selectedLabel={(n) => tr("msc.n_selected", { n })}
                  />
                </div>

                {/* Date range */}
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <div>
                    <Label className="text-xs text-muted-foreground">{tr("common.from")}</Label>
                    <DatePicker
                      value={from}
                      onChange={setFrom}
                      locale={locale}
                      placeholder={tr("common.set")}
                      clearLabel={tr("common.clear")}
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{tr("common.to")}</Label>
                    <DatePicker
                      value={to}
                      onChange={setTo}
                      locale={locale}
                      placeholder={tr("common.set")}
                      clearLabel={tr("common.clear")}
                    />
                  </div>
                </div>

                {/* Quick range chips */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["this_month", tr("tx.range.this_month")],
                      ["last_month", tr("tx.range.last_month")],
                      ["last_7", tr("tx.range.last_7")],
                      ["last_30", tr("tx.range.last_30")],
                      ["this_year", tr("tx.range.this_year")],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setRange(k)}
                      className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Reimbursable filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">{tr("tx.reimb.filter")}:</span>
                  {(["any", "open", "settled", "written_off", "cancelled", "all"] as const).map(
                    (k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setFilterReimb(k)}
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-xs",
                          filterReimb === k
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {k === "any" ? tr("tx.amount_op.any") : tr(`tx.reimb.filter.${k}` as never)}
                      </button>
                    ),
                  )}
                </div>

                {/* Amount filter + sort */}
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <div>
                    <Label className="text-xs text-muted-foreground">{tr("tx.amount")}</Label>
                    <div className="flex items-center gap-1">
                      <Select value={amountOp} onValueChange={(v) => setAmountOp(v as AmountOp)}>
                        <SelectTrigger className="w-[44%]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">{tr("tx.amount_op.any")}</SelectItem>
                          <SelectItem value="lt">{tr("tx.amount_op.lt")}</SelectItem>
                          <SelectItem value="lte">{tr("tx.amount_op.lte")}</SelectItem>
                          <SelectItem value="eq">{tr("tx.amount_op.eq")}</SelectItem>
                          <SelectItem value="gte">{tr("tx.amount_op.gte")}</SelectItem>
                          <SelectItem value="gt">{tr("tx.amount_op.gt")}</SelectItem>
                          <SelectItem value="around">{tr("tx.amount_op.around")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        inputMode="decimal"
                        placeholder="0.00"
                        value={amountVal}
                        disabled={amountOp === "any"}
                        onChange={(e) => setAmountVal(e.target.value)}
                        onBlur={() =>
                          amountVal.trim() && setAmountVal(formatAmountInput(amountVal))
                        }
                        className="flex-1"
                      />
                    </div>
                    {amountOp === "around" && (
                      <div className="mt-1 flex gap-1">
                        {[0.1, 0.15, 0.25, 0.5].map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setTolerance(p)}
                            className={cn(
                              "rounded-full border px-2 py-0.5 text-[11px]",
                              tolerance === p
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border text-muted-foreground hover:bg-accent",
                            )}
                          >
                            {tr("tx.amount.tolerance", { x: Math.round(p * 100) })}
                          </button>
                        ))}
                      </div>
                    )}
                    {/* Amount range presets */}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(
                        [
                          ["lt", "20"],
                          ["lt", "100"],
                          ["gte", "100"],
                          ["gte", "500"],
                        ] as const
                      ).map(([op, v], i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setAmountOp(op);
                            setAmountVal(v);
                          }}
                          className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {op === "lt" ? `< ${v}` : `≥ ${v}`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{tr("tx.sort")}</Label>
                    <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="date_desc">{tr("tx.sort.newest")}</SelectItem>
                        <SelectItem value="date_asc">{tr("tx.sort.oldest")}</SelectItem>
                        <SelectItem value="created_desc">{tr("tx.sort.created_desc")}</SelectItem>
                        <SelectItem value="amount_desc">{tr("tx.sort.amount_desc")}</SelectItem>
                        <SelectItem value="amount_asc">{tr("tx.sort.amount_asc")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {/* Active filter pills: visible even while the filters are collapsed. */}
            {hiddenFilterCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {filterTypes.map((v) => (
                  <FilterPill
                    key={`t-${v}`}
                    onRemove={() => setFilterTypes(filterTypes.filter((x) => x !== v))}
                  >
                    {tr(`add.${v}` as never)}
                  </FilterPill>
                ))}
                {filterAccounts.map((v) => (
                  <FilterPill
                    key={`a-${v}`}
                    onRemove={() => setFilterAccounts(filterAccounts.filter((x) => x !== v))}
                  >
                    {tr("tx.search.label.account")}: {accountById.get(v)?.name ?? v}
                  </FilterPill>
                ))}
                {filterCategories.map((v) => (
                  <FilterPill
                    key={`c-${v}`}
                    onRemove={() => setFilterCategories(filterCategories.filter((x) => x !== v))}
                  >
                    {tr("tx.search.label.category")}:{" "}
                    {v === NO_CATEGORY
                      ? `— ${tr("add.split.no_category")} —`
                      : (categoryById.get(v)?.name ?? v)}
                  </FilterPill>
                ))}
                {filterTags.map((v) => (
                  <FilterPill
                    key={`tg-${v}`}
                    onRemove={() => setFilterTags(filterTags.filter((x) => x !== v))}
                  >
                    {`#${v}`}
                  </FilterPill>
                ))}
                {filterRules.map((v) => (
                  <FilterPill
                    key={`r-${v}`}
                    onRemove={() => setFilterRules(filterRules.filter((x) => x !== v))}
                  >
                    {tr("tx.search.label.rule")}: {ruleById.get(v)?.name ?? v}
                  </FilterPill>
                ))}
                {amountOp !== "any" && amountTarget != null && (
                  <FilterPill
                    onRemove={() => {
                      setAmountOp("any");
                      setAmountVal("");
                    }}
                  >
                    {tr(`tx.amount_op.${amountOp}` as never)} {amountVal}
                  </FilterPill>
                )}
                {fromStr && (
                  <FilterPill onRemove={() => setFrom(null)}>
                    {tr("common.from")}: {format(from!, dateFmt || "yyyy-MM-dd")}
                  </FilterPill>
                )}
                {toStr && (
                  <FilterPill onRemove={() => setTo(null)}>
                    {tr("common.to")}: {format(to!, dateFmt || "yyyy-MM-dd")}
                  </FilterPill>
                )}
                {filterReimb !== "any" && (
                  <FilterPill onRemove={() => setFilterReimb("any")}>
                    {tr("tx.reimb.filter")}: {tr(`tx.reimb.filter.${filterReimb}` as never)}
                  </FilterPill>
                )}
              </div>
            )}

            {showAroundHint && (
              <div className="rounded-md border border-dashed border-border bg-muted/30 p-2 text-xs text-muted-foreground">
                {tr("tx.search_amount_hint", { x: search.trim() })}{" "}
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => {
                    setAmountOp("around");
                    setAmountVal(String(numericTokens[0]));
                    patchSearch({ q: "" });
                  }}
                >
                  {tr("tx.amount_op.around")} (
                  {tr("tx.amount.tolerance", { x: Math.round(tolerance * 100) })})
                </button>
              </div>
            )}
          </CardContent>
        </Card>

        {txQ.isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : sorted.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {tr("tx.no_match")}{" "}
              <Link to="/add" className="text-primary underline-offset-2 hover:underline">
                {tr("tx.add_one")}
              </Link>
              .
            </CardContent>
          </Card>
        ) : view === "table" ? (
          <Card {...listHandlers}>
            <CardContent className="p-0">
              <TransactionTable
                rows={tableRows}
                ctx={rowCtx}
                selected={selected}
                allChecked={selected.size > 0 && selected.size === sorted.length}
                onToggleAll={toggleSelectAll}
                footer={showMoreFooter}
              />
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4" {...listHandlers}>
            {cardSections.map(([date, units]) => (
              <div key={date}>
                {date !== "__flat__" && (
                  <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {format(new Date(date), "EEE, MMM d, yyyy", { locale })}
                  </div>
                )}
                <Card>
                  <CardContent className="divide-y p-0">
                    {units.map((u) =>
                      u.kind === "single" ? (
                        <CardRow
                          key={u.key}
                          tx={u.tx}
                          selected={selected.has(u.tx.id)}
                          ctx={rowCtx}
                        />
                      ) : (
                        <SplitGroupRow
                          key={u.key}
                          groupId={u.groupId}
                          txs={u.txs}
                          selected={u.txs.every((x) => selected.has(x.id))}
                          open={!!openGroups[u.groupId]}
                          ctx={rowCtx}
                        />
                      ),
                    )}
                  </CardContent>
                </Card>
              </div>
            ))}
            {showMoreFooter}
          </div>
        )}

        {selected.size > 0 && <div className="h-44 sm:h-32" aria-hidden />}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-20 z-40 px-3 sm:bottom-4">
          <div
            role="region"
            aria-label={tr("tx.bulk.n_selected", { n: selected.size })}
            className="mx-auto max-w-5xl overflow-hidden rounded-xl border-2 border-primary/50 bg-card shadow-2xl"
          >
            <div className="flex items-start gap-x-6 border-b border-primary/20 bg-primary/10 px-3 py-2 sm:items-baseline">
              <div className="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-1 sm:flex-row sm:items-baseline">
                <span className="whitespace-nowrap text-sm font-medium">
                  {tr("tx.bulk.n_selected", { n: selected.size })}
                </span>
                <SelectionSums
                  txs={selectedTxs}
                  accountById={accountById}
                  settings={settingsQ.data}
                  className="flex-1 sm:justify-between"
                />
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="-mr-1.5 -mt-1 h-9 w-9 shrink-0 sm:hidden"
                onClick={clearSelection}
                aria-label={tr("tx.bulk.clear")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {/* One row to swipe on a phone; wrapped, the buttons would cover half the list. */}
            <div className="flex items-center gap-2 overflow-x-auto p-2 [scrollbar-width:none] sm:flex-wrap [&::-webkit-scrollbar]:hidden [&>button]:shrink-0">
              <Button size="sm" variant="outline" onClick={() => setBulkAction("category")}>
                <FolderTree className="mr-1 h-3.5 w-3.5" /> {tr("tx.bulk.set_category")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setBulkAction("add_tags")}>
                <Tag className="mr-1 h-3.5 w-3.5" /> {tr("tx.bulk.add_tags")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setBulkAction("remove_tags")}
                disabled={selectedTagPool.length === 0}
              >
                <TagsIcon className="mr-1 h-3.5 w-3.5" /> {tr("tx.bulk.remove_tags")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setBulkAction("link")}>
                <Link2 className="mr-1 h-3.5 w-3.5" /> {tr("tx.bulk.link")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive"
                onClick={() => setBulkAction("delete")}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" /> {tr("common.delete")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="hidden sm:inline-flex"
                onClick={clearSelection}
              >
                <X className="mr-1 h-3.5 w-3.5" /> {tr("tx.bulk.clear")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Link together */}
      <Dialog
        open={bulkAction === "link"}
        onOpenChange={(o) => {
          if (!o) setBulkAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("tx.bulk.link")}</DialogTitle>
            <DialogDescription>{tr("tx.bulk.link.help", { n: selected.size })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>{tr("tx.bulk.link.existing")}</Label>
              <Select
                value={bulkLinkId}
                onValueChange={(v) => {
                  setBulkLinkId(v);
                  setBulkLinkTitle("");
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder={tr("tx.bulk.link.existing")} />
                </SelectTrigger>
                <SelectContent>
                  {(linksQ.data ?? []).map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>{tr("tx.bulk.link.new")}</Label>
              <Input
                value={bulkLinkTitle}
                onChange={(e) => {
                  setBulkLinkTitle(e.target.value);
                  if (e.target.value) setBulkLinkId("");
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBulkAction(null)}>
              {tr("common.cancel")}
            </Button>
            <Button
              disabled={bulkBusy || (!bulkLinkId && !bulkLinkTitle.trim())}
              onClick={runBulkLink}
            >
              {tr("tx.bulk.link")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Set category */}
      <Dialog
        open={bulkAction === "category"}
        onOpenChange={(o) => {
          if (!o) setBulkAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("tx.bulk.set_category")}</DialogTitle>
            <DialogDescription>
              {tr("tx.bulk.set_category.help", {
                n: selectedTxs.filter((t) => t.type !== "transfer").length,
              })}
            </DialogDescription>
          </DialogHeader>
          <Select value={bulkCategory} onValueChange={setBulkCategory}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CATEGORY}>{`— ${tr("add.split.no_category")} —`}</SelectItem>
              {(categoriesQ.data ?? [])
                .filter((c) => !c.archived)
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkAction(null)}>
              {tr("common.cancel")}
            </Button>
            <Button
              disabled={bulkBusy}
              onClick={() =>
                runBulk(() =>
                  bulkSetCategory(selectedTxs, bulkCategory === NO_CATEGORY ? null : bulkCategory),
                )
              }
            >
              {tr("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add tags */}
      <Dialog
        open={bulkAction === "add_tags"}
        onOpenChange={(o) => {
          if (!o) setBulkAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("tx.bulk.add_tags")}</DialogTitle>
            <DialogDescription>
              {tr("tx.bulk.add_tags.help", { n: selected.size })}
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={bulkTagInput}
            placeholder="#coop #migros"
            onChange={(e) => setBulkTagInput(e.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            {parseTagInput(bulkTagInput).map((tg) => (
              <Badge
                key={tg}
                variant="secondary"
                className="rounded-full text-[11px]"
              >{`#${tg}`}</Badge>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkAction(null)}>
              {tr("common.cancel")}
            </Button>
            <Button
              disabled={bulkBusy || parseTagInput(bulkTagInput).length === 0}
              onClick={() => runBulk(() => bulkAddTags(selectedTxs, parseTagInput(bulkTagInput)))}
            >
              {tr("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove tags */}
      <Dialog
        open={bulkAction === "remove_tags"}
        onOpenChange={(o) => {
          if (!o) setBulkAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("tx.bulk.remove_tags")}</DialogTitle>
            <DialogDescription>
              {tr("tx.bulk.remove_tags.help", { n: selected.size })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">
            {selectedTagPool.map((tg) => {
              const on = bulkRemoveSel.includes(tg);
              return (
                <button
                  key={tg}
                  type="button"
                  onClick={() =>
                    setBulkRemoveSel((p) => (on ? p.filter((x) => x !== tg) : [...p, tg]))
                  }
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs",
                    on
                      ? "border-destructive bg-destructive/10 text-destructive"
                      : "border-border text-muted-foreground hover:bg-accent",
                  )}
                >
                  {`#${tg}`}
                </button>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkAction(null)}>
              {tr("common.cancel")}
            </Button>
            <Button
              disabled={bulkBusy || bulkRemoveSel.length === 0}
              onClick={() => runBulk(() => bulkRemoveTags(selectedTxs, bulkRemoveSel))}
            >
              {tr("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <Dialog
        open={bulkAction === "delete"}
        onOpenChange={(o) => {
          if (!o) setBulkAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("common.delete")}</DialogTitle>
            <DialogDescription>{tr("tx.bulk.delete.help", { n: selected.size })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkAction(null)}>
              {tr("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={bulkBusy}
              onClick={() => runBulk(() => bulkDeleteTransactions(selectedTxs.map((t) => t.id)))}
            >
              {tr("common.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TransactionLinkSheet
        linkId={openLinkId}
        open={openLinkId !== null}
        onOpenChange={(o) => {
          if (!o) setOpenLinkId(null);
        }}
      />
      <LocationPeekDialog
        location={peekLoc}
        onOpenChange={(o) => {
          if (!o) setPeekLoc(null);
        }}
      />
    </AppShell>
  );
}

function FilterPill({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-accent/40 px-2 py-0.5 text-xs">
      {children}
      <button
        type="button"
        onClick={onRemove}
        className="text-muted-foreground hover:text-foreground"
        aria-label="remove"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
