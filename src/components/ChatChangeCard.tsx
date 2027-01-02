import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { format, parseISO } from "date-fns";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { changeSeen, type FieldChange, type PreparedChange } from "@/lib/ai/chatActions";
import { useDateFormat } from "@/lib/dateFormat";
import { applyChatChanges } from "@/utils/ai.functions";

const YES_NO = ["reimbursable", "book_automatically", "archived", "savings", "closed"];
/** Fields whose value is one of a few words, translated as ai.card.value.*. */
const WORDS = ["type", "kind", "iou", "line"];

/** Changes the user carried out already, so that a reopened chat does not offer them again. */
async function fetchDone(ids: string[]): Promise<string[]> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("metadata")
    .in("metadata->>change_id", ids);
  if (error) throw error;
  return data.map((r) => (r.metadata as { change_id: string }).change_id);
}

/** What the chat would change or delete. Nothing happens before the button is pressed. */
export function ChatChangeCard({ changes }: { changes: PreparedChange[] }) {
  const { t, locale } = useI18n();
  const dateFmt = useDateFormat();
  const qc = useQueryClient();
  const applyFn = useServerFn(applyChatChanges);

  const ids = changes.map((c) => c.id);
  const doneQ = useQuery({ queryKey: ["chat_changes", ids], queryFn: () => fetchDone(ids) });
  const done = new Set(doneQ.data ?? []);
  const open = changes.filter((c) => !done.has(c.id));
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const run = useMutation({
    mutationFn: () =>
      applyFn({
        data: {
          changes: open.map((c) => ({
            id: c.id,
            tool: c.tool,
            args: c.args,
            seen: changeSeen(c),
          })),
        },
      }),
    onSuccess: async ({ results }) => {
      setErrors(
        Object.fromEntries(results.filter((r) => !r.ok).map((r) => [r.id, r.error ?? "error"])),
      );
      await qc.invalidateQueries();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const day = (v: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(v) ? format(parseISO(v), dateFmt, { locale }) : v;
  const value = ({ field }: FieldChange, v: string | null) => {
    if (v === null) return t("ai.card.change.empty");
    if (YES_NO.includes(field)) {
      return t(v === "yes" ? "ai.card.change.yes" : "ai.card.change.no");
    }
    if (WORDS.includes(field)) return t(`ai.card.value.${v}`);
    return day(v);
  };
  const deletes = open.some((c) => c.warnings.includes("no_undo"));

  return (
    <div className="mt-2 rounded-md border bg-background p-2 text-foreground">
      <div className="text-xs text-muted-foreground">{t("ai.card.change.title")}</div>
      <ul className="my-1.5 max-h-80 divide-y overflow-y-auto">
        {changes.map((c) => (
          <li key={c.id} className="space-y-1 py-1.5">
            <div className="font-medium">{t(`ai.card.tool.${c.tool}`)}</div>
            {c.items.map((item, i) => (
              <div key={i} className="text-sm">
                <div className="break-words">{item.title || t("pending.row.untitled")}</div>
                <div className="break-words text-xs text-muted-foreground">
                  {item.details.map(day).join(" · ")}
                </div>
                {item.changes?.map((f, j) => (
                  <div key={j} className="break-words text-xs">
                    <span className="text-muted-foreground">{t(`ai.card.field.${f.field}`)}: </span>
                    {f.from !== null && (
                      <>
                        <span className="text-muted-foreground line-through">
                          {value(f, f.from)}
                        </span>
                        {" → "}
                      </>
                    )}
                    <span className="font-medium">{value(f, f.to)}</span>
                  </div>
                ))}
              </div>
            ))}
            {!done.has(c.id) &&
              c.warnings.map((w) => (
                <div key={w} className="flex items-start gap-1 text-xs text-destructive">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  {t(`ai.card.warn.${w}`)}
                </div>
              ))}
            {done.has(c.id) && (
              <div className="flex items-center gap-1 text-xs text-emerald-600">
                <Check className="h-3 w-3" />
                {t("ai.card.change.done")}
              </div>
            )}
            {errors[c.id] && !done.has(c.id) && (
              <div className="break-words text-xs text-destructive">{errors[c.id]}</div>
            )}
          </li>
        ))}
      </ul>
      {open.length > 0 && (
        <Button
          size="sm"
          variant={deletes ? "destructive" : "default"}
          disabled={run.isPending || !doneQ.isSuccess}
          onClick={() => run.mutate()}
        >
          {run.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
          {deletes && open.length === 1
            ? t("ai.card.change.delete")
            : t("ai.card.change.apply", { n: String(open.length) })}
        </Button>
      )}
    </div>
  );
}
