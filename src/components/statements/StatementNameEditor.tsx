import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import type { StatementImport } from "@/lib/ai/statementTypes";
import { STATEMENT_NAME_MAX, statementName } from "@/lib/statementName";
import { renameStatementImport } from "@/utils/statements.functions";

/** The import's name with a pencil to change it; saving it blank restores the file name. */
export function StatementNameEditor({ imp }: { imp: StatementImport }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const renameFn = useServerFn(renameStatementImport);
  const [draft, setDraft] = React.useState<string | null>(null);

  const renameMut = useMutation({
    mutationFn: (name: string) => renameFn({ data: { id: imp.id, name } }),
    onSuccess: async () => {
      // The name also shows on transactions matched to this statement.
      qc.invalidateQueries({ queryKey: ["statement_refs"] });
      qc.invalidateQueries({ queryKey: ["statement_ref"] });
      qc.invalidateQueries({ queryKey: ["statement_imports"] });
      await qc.invalidateQueries({ queryKey: ["statement_import", imp.id] });
      setDraft(null);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  if (draft === null) {
    const shown = statementName(imp);
    return (
      <div className="flex items-start gap-1">
        <div className="min-w-0">
          <h2 className="break-words text-base font-semibold">{shown}</h2>
          {shown !== imp.file_name && (
            <p className="break-all text-xs text-muted-foreground">{imp.file_name}</p>
          )}
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          aria-label={t("statements.name.edit")}
          title={t("statements.name.edit")}
          onClick={() => setDraft(imp.name ?? "")}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!renameMut.isPending) renameMut.mutate(draft);
      }}
    >
      <Input
        autoFocus
        className="h-9 min-w-0 flex-1"
        aria-label={t("statements.field.name")}
        placeholder={imp.file_name}
        maxLength={STATEMENT_NAME_MAX}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !renameMut.isPending) setDraft(null);
        }}
      />
      <Button
        type="submit"
        size="icon"
        className="h-9 w-9 shrink-0"
        disabled={renameMut.isPending}
        aria-label={t("common.save")}
      >
        {renameMut.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="h-9 w-9 shrink-0"
        disabled={renameMut.isPending}
        aria-label={t("common.cancel")}
        onClick={() => setDraft(null)}
      >
        <X className="h-4 w-4" />
      </Button>
    </form>
  );
}
