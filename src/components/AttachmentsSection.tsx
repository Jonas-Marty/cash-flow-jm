import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Paperclip, Trash2, ExternalLink, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/i18n";
import { NextcloudFilePicker, type PickedFile } from "@/components/NextcloudFilePicker";
import { useNextcloudNames } from "@/hooks/useNextcloudNames";
import { getNextcloudStatus } from "@/utils/nextcloud.functions";

interface AttachmentRow {
  id: string;
  transaction_id: string;
  source: string;
  display_name: string;
  link_url: string;
  added_at: string;
}

export interface DraftAttachment {
  source: string;
  display_name: string;
  link_url: string;
  /** Nextcloud file id: the link is built from it and survives a rename. */
  external_id?: string | null;
  external_path?: string | null;
}

/** The columns a picked Nextcloud file fills on transaction_attachments. */
function attachmentFromPick(f: PickedFile): DraftAttachment {
  return {
    source: "nextcloud",
    display_name: f.name,
    link_url: f.link_url,
    external_id: f.file_id,
    external_path: f.path,
  };
}

type Props =
  | {
      transactionId: string;
      statementId?: never;
      draft?: never;
      items?: never;
      onItemsChange?: never;
    }
  | {
      statementId: string;
      transactionId?: never;
      draft?: never;
      items?: never;
      onItemsChange?: never;
    }
  | {
      draft: true;
      items: DraftAttachment[];
      onItemsChange: (items: DraftAttachment[]) => void;
      transactionId?: never;
      statementId?: never;
    };

export function AttachmentsSection(props: Props) {
  const isDraft = "draft" in props && props.draft === true;
  const transactionId = !isDraft && "transactionId" in props ? props.transactionId : undefined;
  const statementId = !isDraft && "statementId" in props ? props.statementId : undefined;
  const parentKey = transactionId ?? statementId ?? "";
  const parentCol = transactionId ? "transaction_id" : "statement_id";
  const { t } = useI18n();
  const qc = useQueryClient();
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const statusFn = useServerFn(getNextcloudStatus);
  const statusQ = useQuery({ queryKey: ["nextcloud_status"], queryFn: () => statusFn() });
  const connected = !!statusQ.data?.connected;

  const q = useQuery({
    queryKey: ["attachments", parentCol, parentKey],
    enabled: !isDraft && !!parentKey,
    queryFn: async (): Promise<AttachmentRow[]> => {
      const { data, error } = await supabase
        .from("transaction_attachments")
        .select("id, transaction_id, source, display_name, link_url, added_at")
        .eq(parentCol, parentKey)
        .order("added_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as AttachmentRow[];
    },
  });

  useNextcloudNames(
    "attachments",
    (q.data ?? []).filter((a) => a.source === "nextcloud").map((a) => a.id),
  );

  const onPick = async (f: PickedFile) => {
    if (isDraft) {
      const draftProps = props as Extract<Props, { draft: true }>;
      draftProps.onItemsChange([attachmentFromPick(f), ...draftProps.items]);
      toast.success(t("attachments.added"));
      return;
    }
    const { error } = await supabase.from("transaction_attachments").insert({
      transaction_id: transactionId ?? null,
      statement_id: statementId ?? null,
      ...attachmentFromPick(f),
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("attachments.added"));
    qc.invalidateQueries({ queryKey: ["attachments", parentCol, parentKey] });
  };

  const onDelete = async (id: string) => {
    if (!confirm(t("attachments.confirm_delete"))) return;
    const { error } = await supabase.from("transaction_attachments").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    qc.invalidateQueries({ queryKey: ["attachments", parentCol, parentKey] });
  };

  const onDeleteDraft = (idx: number) => {
    if (!confirm(t("attachments.confirm_delete"))) return;
    const draftProps = props as Extract<Props, { draft: true }>;
    draftProps.onItemsChange(draftProps.items.filter((_, i) => i !== idx));
  };

  const items = isDraft
    ? (props as Extract<Props, { draft: true }>).items.map((it, i) => ({
        id: `draft-${i}`,
        transaction_id: "",
        source: it.source,
        display_name: it.display_name,
        link_url: it.link_url,
        added_at: "",
        _draftIdx: i,
      }))
    : (q.data ?? []).map((a) => ({ ...a, _draftIdx: -1 }));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Paperclip className="h-4 w-4" /> {t("attachments.title")}
          {items.length > 0 && <span className="text-muted-foreground">({items.length})</span>}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!connected}
          onClick={() => setPickerOpen(true)}
        >
          <Plus className="mr-1 h-3 w-3" /> {t("attachments.add")}
        </Button>
      </div>
      {statusQ.data && !connected && (
        <p className="text-xs text-muted-foreground">
          {statusQ.data.lost ? t("nextcloud.reconnect_needed") : t("attachments.not_connected")}{" "}
          <Link to="/settings" hash="nextcloud" className="underline hover:text-foreground">
            {t("nextcloud.open_settings")}
          </Link>
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("attachments.empty")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((a) => (
            <li key={a.id} className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm">
              <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <a
                href={a.link_url}
                target="_blank"
                rel="noopener noreferrer"
                className="w-0 min-w-0 flex-1 truncate hover:underline"
                title={a.display_name}
              >
                {a.display_name}
              </a>
              <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                {a.source}
              </span>
              <a
                href={a.link_url}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 text-muted-foreground hover:text-foreground"
                title={a.link_url}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() => (isDraft ? onDeleteDraft(a._draftIdx) : onDelete(a.id))}
                className="shrink-0 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <NextcloudFilePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onPick={onPick}
        kind="receipt"
      />
    </div>
  );
}
