import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ACCOUNT_NUMBERS_MAX } from "@/lib/accountNumbers";
import { importState } from "@/lib/statementImportState";
import { STATEMENT_NAME_MAX } from "@/lib/statementName";
import { authorizeApi } from "@/utils/api-auth.server";
import {
  ImportRefused,
  queueStatementImport,
  rememberNumbers,
} from "@/utils/statementImports.server";
import { log } from "@/lib/logger";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const bodySchema = z.object({
  account_id: z.string().uuid(),
  path: z.string().min(1).max(1000),
  file_id: z
    .string()
    .regex(/^\d{1,20}$/)
    .nullable()
    .optional(),
  external_id: z.string().min(1).max(100),
  name: z.string().max(STATEMENT_NAME_MAX).nullable().optional(),
  account_numbers: z.array(z.string().max(100)).max(ACCOUNT_NUMBERS_MAX).optional(),
});

export const Route = createFileRoute("/api/public/statement-imports")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: corsHeaders }),
      POST: async ({ request }) => {
        const auth = await authorizeApi(request, "full");
        if (auth instanceof Response) return auth;

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ error: "Invalid JSON body" }, 400);
        }
        const parsed = bodySchema.safeParse(body);
        if (!parsed.success) {
          return json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
        }
        const p = parsed.data;

        try {
          const { data: account, error } = await supabaseAdmin
            .from("accounts")
            .select("id")
            .eq("id", p.account_id)
            .eq("user_id", auth.userId)
            .eq("archived", false)
            .maybeSingle();
          if (error) throw new Error(error.message);
          if (!account) return json({ error: "Account not found" }, 404);

          const result = await queueStatementImport(auth.userId, {
            account_id: p.account_id,
            path: p.path,
            file_id: p.file_id ?? null,
            external_id: p.external_id,
            name: p.name ?? null,
          });
          if (p.account_numbers?.length) {
            await rememberNumbers(auth.userId, p.account_id, p.account_numbers);
          }
          const { id, account_id, name, file_name, error_message } = result.import;
          return json(
            {
              import: {
                id,
                account_id,
                name,
                file_name,
                state: importState(result.import),
                error: error_message,
              },
              deduplicated: result.deduplicated,
            },
            result.deduplicated ? 200 : 202,
          );
        } catch (e) {
          if (e instanceof ImportRefused) return json({ error: e.message }, e.status);
          log.error({
            event: "api.public.statement_imports.error",
            err: e instanceof Error ? e.message : String(e),
            userId: auth.userId,
          });
          return json({ error: "Internal server error" }, 500);
        }
      },
    },
  },
});
