import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type {
  StatementImport,
  StatementImportDetail,
  StatementImportListItem,
  StatementLine,
  StatementRef,
} from "@/lib/ai/statementTypes";
import { STATEMENT_NAME_MAX, normalizeStatementName } from "@/lib/statementName";
import { isOpenLine } from "@/lib/statementProgress";

export const listStatementImports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ imports: StatementImportListItem[] }> => {
    const { data, error } = await context.supabase
      .from("statement_imports")
      .select(
        "id, account_id, name, file_name, file_source, storage_path, external_url, file_type, period_from, period_to, closing_balance, currency_code, status, error_message, updated_at, model, match_window_days, created_at, lines:statement_import_lines(match_status)",
      )
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return {
      imports: (data || []).map(({ lines, ...imp }) => ({
        ...(imp as StatementImport),
        line_count: lines.length,
        open_count: lines.filter(isOpenLine).length,
      })),
    };
  });

export const getStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<StatementImportDetail> => {
    const { buildImportDetail } = await import("./statements.detail.server");
    return buildImportDetail(context.supabase, data.id);
  });

export const extractStatement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        account_id: z.string().uuid(),
        name: z.string().max(STATEMENT_NAME_MAX).nullable().optional(),
        file_name: z.string().max(200).default("statement.pdf"),
        file_base64: z.string().min(100),
        file_type: z.string().max(100).nullable().optional(),
        invert_amounts: z.boolean().optional(),
        window_days: z.number().int().min(0).max(30).optional(),
        endpoint_id: z.string().uuid().nullable().optional(),
        external_url: z.string().url().max(2000).nullable().optional(),
        external_source: z.string().max(50).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ import_id: string }> => {
    const { runStatementExtraction } = await import("./statements.detail.server");
    const res = await runStatementExtraction(context.supabase, context.userId, data);
    await classifyBestEffort(context.supabase, context.userId, res.import_id);
    return res;
  });

async function classifyBestEffort(sb: SupabaseClient, userId: string, importId: string) {
  try {
    const { classifyOpenStatementLines } = await import("./statements.classify.server");
    await classifyOpenStatementLines(sb, userId, importId);
  } catch {
    // Field guessing is best effort; the import itself already succeeded.
  }
  try {
    const { suggestStatementRepayments } = await import("./repaymentSuggest.server");
    await suggestStatementRepayments(sb, userId, importId);
  } catch {
    // As above.
  }
}

/**
 * Import a statement straight from the user's Nextcloud. The server fetches
 * the file itself, so it never travels through the browser, and the import
 * keeps a permalink to it instead of storing a copy in our bucket.
 */
export const extractStatementFromNextcloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        account_id: z.string().uuid(),
        name: z.string().max(STATEMENT_NAME_MAX).nullable().optional(),
        path: z.string().min(1).max(1000),
        file_id: z
          .string()
          .regex(/^\d{1,20}$/)
          .nullable()
          .optional(),
        invert_amounts: z.boolean().optional(),
        window_days: z.number().int().min(0).max(30).optional(),
        endpoint_id: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ import_id: string }> => {
    const { downloadFile } = await import("./nextcloud.server");
    const { fileLink } = await import("@/lib/nextcloudDav");
    const { runStatementExtraction } = await import("./statements.detail.server");
    const file = await downloadFile(context.userId, data.path);
    const res = await runStatementExtraction(context.supabase, context.userId, {
      account_id: data.account_id,
      name: data.name,
      file_name: file.name.slice(0, 200),
      file_base64: Buffer.from(file.bytes).toString("base64"),
      file_type: file.mime,
      invert_amounts: data.invert_amounts,
      window_days: data.window_days,
      endpoint_id: data.endpoint_id ?? null,
      // Built here from the stored server URL, never taken from the browser.
      external_url: fileLink(file.baseUrl, data.path, data.file_id ?? null),
      external_source: "nextcloud",
    });
    await classifyBestEffort(context.supabase, context.userId, res.import_id);
    return res;
  });

/** Read a file sent through the API again after it failed. */
export const retryStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ started: boolean }> => {
    const { retryQueuedImport } = await import("./statementImports.server");
    return { started: await retryQueuedImport(context.userId, data.id) };
  });

export const rematchStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        window_days: z.number().int().min(0).max(30),
        /** The button, not a changed date: look again at payments checked before. */
        recheck: z.boolean().optional(),
        period_from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        period_to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<StatementImportDetail> => {
    const { rematchImport } = await import("./statements.detail.server");
    const detail = await rematchImport(context.supabase, data.id, data.window_days, {
      from: data.period_from,
      to: data.period_to,
    });
    let changed = 0;
    try {
      const { classifyOpenStatementLines } = await import("./statements.classify.server");
      changed += (await classifyOpenStatementLines(context.supabase, context.userId, data.id))
        .classified;
    } catch {
      // ignore: re-analysis of matches already happened
    }
    try {
      const { suggestStatementRepayments } = await import("./repaymentSuggest.server");
      changed += await suggestStatementRepayments(
        context.supabase,
        context.userId,
        data.id,
        data.recheck,
      );
    } catch {
      // ignore, as above
    }
    if (changed === 0) return detail;
    const { buildImportDetail } = await import("./statements.detail.server");
    return buildImportDetail(context.supabase, data.id);
  });

export const resolveStatementLine = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        line_id: z.string().uuid(),
        decision: z.enum(["ignore", "confirm", "reset", "link"]),
        transaction_id: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ line: StatementLine }> => {
    const { applyLineDecision } = await import("./statements.detail.server");
    return applyLineDecision(context.supabase, data);
  });

/** Name an import; a blank name clears it, so the file name shows again. */
export const renameStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ id: z.string().uuid(), name: z.string().max(STATEMENT_NAME_MAX).nullable() })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ name: string | null }> => {
    const { data: row, error } = await context.supabase
      .from("statement_imports")
      .update({ name: normalizeStatementName(data.name) })
      .eq("id", data.id)
      .select("name")
      .single();
    if (error) throw new Error(error.message);
    return { name: row.name };
  });

export const deleteStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { deleteImportWithFile } = await import("./statements.detail.server");
    await deleteImportWithFile(context.supabase, data.id);
    return { ok: true };
  });

export const getStatementFileUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(
    async ({
      data,
      context,
    }): Promise<{ url: string | null; file_name: string; source: string }> => {
      const { getStatementFileLink } = await import("./statements.detail.server");
      return getStatementFileLink(context.supabase, data.id);
    },
  );

export const getStatementRefsForTransactions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ transaction_ids: z.array(z.string().uuid()).max(500) }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ refs: StatementRef[] }> => {
    const { statementRefsFor } = await import("./statements.detail.server");
    return { refs: await statementRefsFor(context.supabase, data.transaction_ids) };
  });
export const commitStatementLines = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        import_id: z.string().uuid(),
        rows: z
          .array(
            z.object({
              line_id: z.string().uuid(),
              occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              amount: z.number().finite().positive(),
              type: z.enum(["expense", "income"]),
              description: z.string().max(500).nullable(),
              note: z.string().max(2000).nullable(),
              category_id: z.string().uuid().nullable(),
              latitude: z.number().min(-90).max(90).nullable().optional(),
              longitude: z.number().min(-180).max(180).nullable().optional(),
              location_label: z.string().max(500).nullable().optional(),
              location_source: z.string().max(20).nullable().optional(),
              /** Incomes only: the expense this pays back. */
              repays_transaction_id: z.string().uuid().nullable().optional(),
            }),
          )
          .min(1)
          .max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { commitStatementLines: run } = await import("./statements.detail.server");
    return run(context.supabase, context.userId, data);
  });
