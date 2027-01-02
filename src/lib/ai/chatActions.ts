// Client-safe: the cards under a chat reply that write something once pressed.

import type { AssistantAction } from "./types";

/** An entry the chat prepared. `args` is what the model asked for, `id` what it will be booked as. */
export interface PreparedBooking {
  id: string;
  args: Record<string, string | number | boolean>;
  type: "expense" | "income" | "transfer";
  amount: number;
  currency: string;
  date: string;
  account: string;
  to_account: string | null;
  category: string | null;
  description: string | null;
  note: string | null;
  /** Transfers between currencies: what arrives. */
  received: string | null;
  /** Who will pay an expense back. */
  person: string | null;
  /** The expense it repays. */
  repays: string | null;
}

export interface PreparedLink {
  id: string;
  description: string | null;
  date: string;
  amount: number;
}

/** What a change does to one field; null is empty. */
export interface FieldChange {
  field: string;
  from: string | null;
  to: string | null;
}

/** One entry a change touches. Without `changes` the tool's name says what happens to it. */
export interface ChangeItem {
  title: string;
  details: string[];
  changes?: FieldChange[];
}

/** Side effects the user should know before agreeing. */
export type ChangeWarning =
  | "no_undo"
  | "unlinks_repayments"
  | "on_statement"
  | "due_again"
  | "whole_split"
  | "loses_category";

/** What a tool call would change, for the user to check. */
export interface Change {
  items: ChangeItem[];
  warnings: ChangeWarning[];
}

/** A change the chat prepared. `args` is what the model asked for, as JSON. */
export interface PreparedChange extends Change {
  id: string;
  tool: string;
  args: string;
}

/** What the user saw and agreed to. A plan that reads differently by now is not carried out. */
export const changeSeen = ({ items, warnings }: Change) => JSON.stringify([items, warnings]);

/** As many changes as applyChatChanges takes in one press. */
export const MAX_CARD_CHANGES = 50;

/** As many as bookChatEntries takes in one press. */
export const MAX_CARD_ENTRIES = 200;

const waitsForUser = (a: AssistantAction) =>
  a.kind === "book_entries" || a.kind === "link_booked" || a.kind === "apply_changes";

/**
 * A reply has room for one card. Entries to book join the ones already on it, a
 * button that only opens a page gives way, and anything else is refused, so
 * that the model does not point at a card nobody sees.
 */
export function addAction(
  shown: AssistantAction | null,
  next: AssistantAction,
): { action: AssistantAction; added: boolean } {
  if (!shown || !waitsForUser(shown)) return { action: next, added: true };
  if (shown.kind === "book_entries" && next.kind === "book_entries") {
    if (shown.entries.length + next.entries.length > MAX_CARD_ENTRIES) {
      return { action: shown, added: false };
    }
    return { action: { ...shown, entries: [...shown.entries, ...next.entries] }, added: true };
  }
  if (
    shown.kind === "link_booked" &&
    next.kind === "link_booked" &&
    shown.expense_id === next.expense_id
  ) {
    const had = new Set(shown.incomes.map((i) => i.id));
    const incomes = [...shown.incomes, ...next.incomes.filter((i) => !had.has(i.id))];
    return { action: { ...shown, incomes }, added: true };
  }
  if (shown.kind === "apply_changes" && next.kind === "apply_changes") {
    const changes = [...shown.changes, ...next.changes];
    if (changes.length <= MAX_CARD_CHANGES) return { action: { ...shown, changes }, added: true };
  }
  return { action: shown, added: false };
}
