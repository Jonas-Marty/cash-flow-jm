// Client-safe shared types for statement import.

export type StatementLineMatchStatus = "exact" | "probable" | "unmatched" | "ignored" | "resolved";

export interface StatementLine {
  id: string;
  line_no: number;
  booking_date: string | null;
  value_date: string | null;
  description: string;
  amount: number;
  raw_text: string | null;
  match_status: StatementLineMatchStatus;
  matched_transaction_id: string | null;
  match_score: number | null;
  decision: string | null;
  /** AI-guessed fields for lines with no matching transaction yet. */
  suggested_description?: string | null;
  suggested_category_id?: string | null;
  suggested_tags?: string[] | null;
  /** An open expense this incoming line may pay back, and why (readReason). */
  suggested_repays_id?: string | null;
  suggested_repays_reason?: import("@/lib/repaymentSuggest").RepayReason | null;
}

export interface StatementImport {
  id: string;
  account_id: string;
  /** The user's own name for the import; null shows file_name (see statementName). */
  name: string | null;
  file_name: string;
  /** Where the source document lives: none | internal | nextcloud | external. */
  file_source: string;
  storage_path: string | null;
  external_url: string | null;
  file_type: string | null;
  period_from: string | null;
  period_to: string | null;
  closing_balance: number | null;
  currency_code: string | null;
  /** processing | failed | extracted | matched; read it through importState. */
  status: string;
  /** Why reading a file sent through the API failed. */
  error_message: string | null;
  updated_at: string;
  model: string | null;
  match_window_days: number;
  created_at: string;
}

/** An import as the list shows it, with how far its lines are worked through. */
export interface StatementImportListItem extends StatementImport {
  line_count: number;
  /** Lines still waiting for a decision (see isOpenLine). */
  open_count: number;
}

/** A transaction (or summed split group) in the app that the statement did not cover. */
export interface UnmatchedAppTransaction {
  key: string;
  transaction_id: string;
  split_group_id: string | null;
  occurred_on: string;
  amount: number;
  description: string;
}

export interface StatementImportDetail {
  import: StatementImport;
  lines: StatementLine[];
  matched: Record<string, { occurred_on: string; amount: number; description: string }>;
  unmatched_app: UnmatchedAppTransaction[];
}

/** Reverse link: the statement document a transaction was matched on. */
export interface StatementRef {
  transaction_id: string;
  import_id: string;
  name: string | null;
  file_name: string;
  file_source: string;
  period_from: string | null;
  period_to: string | null;
  line_no: number;
}
