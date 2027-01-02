import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { ProgressRing } from "@/components/ProgressRing";
import { StatementDocButton } from "@/components/StatementDocLink";
import { useI18n } from "@/i18n";
import type { StatementImportListItem } from "@/lib/ai/statementTypes";
import { importState } from "@/lib/statementImportState";
import { statementName } from "@/lib/statementName";
import { settledArc } from "@/lib/statementProgress";
import { cn } from "@/lib/utils";

/** One import in the list: its name in full, and a ring for the lines still open. */
export function StatementListItem({
  imp,
  active,
  onOpen,
  onDelete,
}: {
  imp: StatementImportListItem;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const state = importState(imp);
  const counted = state === "ready" && imp.line_count > 0;
  const progress = !counted
    ? null
    : imp.open_count === 0
      ? t("statements.progress.done", { total: String(imp.line_count) })
      : t("statements.progress", {
          open: String(imp.open_count),
          total: String(imp.line_count),
        });

  return (
    <div
      className={cn("relative rounded-md text-sm", active ? "bg-accent" : "hover:bg-muted")}
      title={progress ?? undefined}
    >
      <button
        className="grid w-full grid-cols-[22px_minmax(0,1fr)] gap-x-2.5 rounded-md px-2 py-1.5 text-left"
        onClick={onOpen}
      >
        <span className="flex h-5 items-center justify-center">
          {state === "processing" ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : state === "failed" ? (
            <AlertTriangle className="h-4 w-4 text-destructive" />
          ) : (
            <ProgressRing
              value={counted ? settledArc(imp.open_count, imp.line_count) : 0}
              trackClassName={counted ? "stroke-destructive" : undefined}
            />
          )}
        </span>
        <span className="min-w-0">
          <span className="block font-medium [overflow-wrap:anywhere]">{statementName(imp)}</span>
          {/* The two buttons sit at the end of this line, so the name has the full width. */}
          <span className="flex min-h-7 items-center pr-14 text-xs text-muted-foreground">
            {state === "ready"
              ? `${imp.period_from ?? "?"} – ${imp.period_to ?? "?"}`
              : t(`statements.state.${state}`)}
          </span>
          {progress && <span className="sr-only">{progress}</span>}
        </span>
      </button>
      <div className="absolute bottom-1.5 right-1 flex items-center">
        <StatementDocButton
          importId={imp.id}
          hasDocument={imp.file_source !== "none"}
          size="icon"
          variant="ghost"
          className="h-7 w-7"
        />
        <button
          className="flex h-7 w-7 items-center justify-center text-muted-foreground hover:text-destructive"
          aria-label={t("common.delete")}
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
