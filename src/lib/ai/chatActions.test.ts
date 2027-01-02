import { describe, expect, it } from "vitest";

import {
  addAction,
  MAX_CARD_ENTRIES,
  type PreparedBooking,
  type PreparedChange,
} from "./chatActions";
import type { AssistantAction } from "./types";

const book = (...ids: string[]): AssistantAction => ({
  kind: "book_entries",
  label: "Book",
  entries: ids.map((id) => ({ id }) as PreparedBooking),
});
const link = (expense: string, ...ids: string[]): AssistantAction => ({
  kind: "link_booked",
  label: "Link",
  expense_id: expense,
  expense,
  incomes: ids.map((id) => ({ id, description: null, date: "2027-01-02", amount: 1 })),
});
const change = (...ids: string[]): AssistantAction => ({
  kind: "apply_changes",
  label: "Apply",
  changes: ids.map((id) => ({ id }) as PreparedChange),
});
const pending: AssistantAction = { kind: "open_pending", label: "Pending" };

describe("addAction", () => {
  it("keeps every entry the model prepared in several calls", () => {
    expect(addAction(book("a"), book("b", "c")).action).toEqual(book("a", "b", "c"));
  });
  it("does not grow beyond what one press can book", () => {
    const full = book(...Array.from({ length: MAX_CARD_ENTRIES }, (_, i) => String(i)));
    expect(addAction(full, book("x"))).toEqual({ action: full, added: false });
  });
  it("never drops a card that waits for the user", () => {
    expect(addAction(book("a"), pending)).toEqual({ action: book("a"), added: false });
    expect(addAction(book("a"), link("x", "1"))).toEqual({ action: book("a"), added: false });
    expect(addAction(pending, book("a"))).toEqual({ action: book("a"), added: true });
  });
  it("keeps changes together, apart from bookings", () => {
    expect(addAction(change("a"), change("b")).action).toEqual(change("a", "b"));
    expect(addAction(change("a"), book("b"))).toEqual({ action: change("a"), added: false });
    expect(addAction(change("a"), pending).added).toBe(false);
  });
  it("joins links to the same expense only", () => {
    expect(addAction(link("x", "1"), link("x", "1", "2")).action).toEqual(link("x", "1", "2"));
    expect(addAction(link("x", "1"), link("y", "2")).added).toBe(false);
  });
});
