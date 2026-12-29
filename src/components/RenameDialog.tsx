import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { RECONCILE_CATEGORY_NAME } from "@/lib/finance";

/** What is being renamed: a budget (category) or a group of budgets. */
export interface RenameTarget {
  table: "categories" | "category_groups";
  id: string;
  name: string;
}

/**
 * Changes the name of a budget or a group. Everything refers to both by id, so
 * bookings, plans and rules follow along.
 *
 * The one exception is the budget for reconcile corrections: it is looked up by its
 * name. Renamed, the next correction would create a second one; and with two of that
 * name the lookup fails. So that name can neither be given up nor taken.
 */
export function RenameDialog({
  target,
  onClose,
}: {
  target: RenameTarget | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [name, setName] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (target) setName(target.name);
  }, [target]);

  const isGroup = target?.table === "category_groups";
  const reserved = !isGroup && target?.name === RECONCILE_CATEGORY_NAME;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || reserved || saving) return;
    const next = name.trim();
    if (!next) return void toast.error(t("toast.name_required"));
    if (next === target.name) return onClose();
    if (!isGroup && next === RECONCILE_CATEGORY_NAME) {
      return void toast.error(t("rename_budget.name_taken", { name: next }));
    }
    setSaving(true);
    const { error } = await supabase.from(target.table).update({ name: next }).eq("id", target.id);
    setSaving(false);
    if (error) return void toast.error(error.message);
    toast.success(t("toast.saved"));
    onClose();
    qc.invalidateQueries();
  };

  return (
    <Dialog
      open={!!target}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <form onSubmit={save} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t(isGroup ? "rename_group.title" : "rename_budget.title")}</DialogTitle>
            <DialogDescription>
              {t(
                isGroup
                  ? "rename_group.hint"
                  : reserved
                    ? "rename_budget.reserved"
                    : "rename_budget.hint",
              )}
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="rename-name" className="mb-1 block text-xs text-muted-foreground">
              {t("common.name")}
            </Label>
            <Input
              id="rename-name"
              value={name}
              disabled={reserved}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={reserved || saving}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
