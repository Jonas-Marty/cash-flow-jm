/**
 * The numbers a statement prints for an account: IBAN, account number, card number.
 *
 * Banks mask card numbers ("1234 56XX XXXX 1234", "XXXX 1234") and print an IBAN on one
 * document and the bare account number on the next, so two numbers can mean the same
 * account without being equal. Everything here is pure; the API and Settings share it.
 */

export const ACCOUNT_NUMBER_MAX = 60;
export const ACCOUNT_NUMBERS_MAX = 20;

/** Fewer digits than this occur by chance inside an IBAN. */
const MIN_CONTAINED_DIGITS = 8;
const MIN_ACCOUNT_DIGITS = 5;

type Parsed =
  | { kind: "iban"; value: string }
  | { kind: "card"; value: string }
  | { kind: "account"; value: string };

/** Letters, digits and `*` for a masked position, without separators. */
function compact(raw: string): string {
  return (
    raw
      .toUpperCase()
      .replace(/X{2,}/g, (run) => "*".repeat(run.length))
      .replace(/[•●#]/g, "*")
      .replace(/[^A-Z0-9*]/g, "")
      // "56X XXX": a single X beside a masked position is masked too.
      .replace(/X(?=\*)|(?<=\*)X/g, "*")
  );
}

function isIban(s: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let rest = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) {
    for (const d of parseInt(ch, 36).toString()) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** A complete card number: starts like one and its check digit is right. */
function isCardNumber(s: string): boolean {
  if (!/^[2-6]\d{12,18}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    let d = Number(s[s.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * Sixteen digits printed in fours are a card number, even when a misread digit breaks its
 * check. Returns the digits, without a label before or after them.
 */
function printedCard(raw: string): string | null {
  const found = /^\D*([1-9]\d{3}(?:[\s-]+\d{4}){3})(?![\s-]*\d)/.exec(raw);
  return found ? found[1].replace(/\D/g, "") : null;
}

/** Only the first six and last four digits of a card number stay. */
function maskCard(s: string): string {
  if (s.length < 13) return s;
  return [...s].map((ch, i) => (i < 6 || i >= s.length - 4 ? ch : "*")).join("");
}

function parse(raw: string): Parsed | null {
  const s = compact(raw.replace(/^\s*iban\b/i, ""));
  if (isIban(s)) return { kind: "iban", value: s };
  if (isCardNumber(s)) return { kind: "card", value: maskCard(s) };
  const printed = printedCard(raw);
  if (printed) return { kind: "card", value: maskCard(printed) };
  // Without its last four digits a masked number says nothing about which card it is.
  if (s.includes("*")) {
    const tail = /[\d*]*\d{4}$/.exec(s)?.[0];
    return tail?.includes("*") ? { kind: "card", value: maskCard(tail) } : null;
  }
  // A label copied along ("Konto 6090000000") is not part of the number.
  const value = s.replace(/^[A-Z]+(?=\d)/, "");
  return value.replace(/\D/g, "").length >= MIN_ACCOUNT_DIGITS ? { kind: "account", value } : null;
}

/**
 * The form a number is stored and shown in, or null when it identifies nothing.
 * A full card number never leaves this function.
 */
export function cleanAccountNumber(raw: string): string | null {
  const p = parse(raw);
  if (!p) return null;
  if (p.kind === "account") return raw.trim().replace(/\s+/g, " ").slice(0, ACCOUNT_NUMBER_MAX);
  return p.value.replace(/\*/g, "X").replace(/(.{4})(?=.)/g, "$1 ");
}

const withoutLeadingZeros = (s: string) => s.replace(/^0+/, "");

function sameCard(a: string, b: string): boolean {
  if (a.length >= 13 && b.length >= 13 && a.length !== b.length) return false;
  for (let i = 1; i <= Math.min(a.length, b.length); i++) {
    const x = a[a.length - i];
    const y = b[b.length - i];
    if (x !== "*" && y !== "*" && x !== y) return false;
  }
  return true;
}

/** An IBAN's part after country and check digits holds the bank and the account number. */
function ibanHolds(iban: string, account: string): boolean {
  const wanted = withoutLeadingZeros(account);
  const own = iban.slice(4);
  // Swiss and Liechtenstein IBANs: five digits for the bank, twelve for the account.
  if (/^(CH|LI)/.test(iban) && withoutLeadingZeros(own.slice(5)) === wanted) return true;
  return wanted.length >= MIN_CONTAINED_DIGITS && own.includes(wanted);
}

/** Whether two printed numbers can mean the same account. */
export function sameAccountNumber(a: string, b: string): boolean {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  if (x.kind === "card" || y.kind === "card") {
    return x.kind === y.kind && sameCard(x.value, y.value);
  }
  if (x.kind === y.kind) return withoutLeadingZeros(x.value) === withoutLeadingZeros(y.value);
  return x.kind === "iban" ? ibanHolds(x.value, y.value) : ibanHolds(y.value, x.value);
}

/** Cleaned, without what identifies nothing and without repeats. */
export function cleanAccountNumbers(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const n = cleanAccountNumber(r);
    if (n && !out.some((o) => compact(o) === compact(n))) out.push(n);
  }
  return out.slice(0, ACCOUNT_NUMBERS_MAX);
}

export interface NumberedAccount {
  id: string;
  currency_code: string;
  archived: boolean;
  statement_numbers: string[];
}

const holds = (account: NumberedAccount, n: string) =>
  account.statement_numbers.some((own) => sameAccountNumber(own, n));

/**
 * The accounts a statement with these numbers can belong to. Accounts may share a number
 * when their currencies differ, so a known statement currency decides between them.
 */
export function accountsForNumbers<T extends NumberedAccount>(
  accounts: readonly T[],
  numbers: readonly string[],
  currency: string | null,
): T[] {
  return accounts.filter(
    (a) =>
      !a.archived &&
      (!currency || a.currency_code === currency) &&
      numbers.some((n) => holds(a, n)),
  );
}

/** Another account in the same currency that already has this number. */
export function numberHolder<T extends NumberedAccount>(
  accounts: readonly T[],
  target: { id: string; currency_code: string },
  number: string,
): T | null {
  return (
    accounts.find(
      (a) => a.id !== target.id && a.currency_code === target.currency_code && holds(a, number),
    ) ?? null
  );
}

/**
 * What to store so that these numbers lead to `target` from now on: they are added there,
 * and taken off any other account in the same currency. Returns only accounts that change.
 */
export function learnNumbers(
  accounts: readonly NumberedAccount[],
  targetId: string,
  numbers: readonly string[],
): { id: string; statement_numbers: string[] }[] {
  const target = accounts.find((a) => a.id === targetId);
  const clean = cleanAccountNumbers(numbers);
  if (!target || clean.length === 0) return [];
  const changes: { id: string; statement_numbers: string[] }[] = [];
  for (const a of accounts) {
    const before = a.statement_numbers;
    let after = before;
    if (a.id === targetId) {
      after = [...before, ...clean.filter((n) => !holds(a, n))].slice(-ACCOUNT_NUMBERS_MAX);
    } else if (a.currency_code === target.currency_code) {
      after = before.filter((own) => !clean.some((n) => sameAccountNumber(own, n)));
    }
    if (after.length !== before.length || after.some((n, i) => n !== before[i])) {
      changes.push({ id: a.id, statement_numbers: after });
    }
  }
  return changes;
}
