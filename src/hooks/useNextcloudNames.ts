import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getNextcloudStatus, refreshNextcloudNames } from "@/utils/nextcloud.functions";

type Kind = "attachments" | "imports";
type Ids = Record<Kind, string[]>;

const MAX_IDS = 200;

let waiting: { ids: Record<Kind, Set<string>>; result: Promise<Ids> } | null = null;

/** One request for everything that asks at the same moment: /reconcile has a list per statement. */
function refreshTogether(send: (ids: Ids) => Promise<Ids>, kind: Kind, ids: string[]) {
  if (!waiting || waiting.ids[kind].size + ids.length > MAX_IDS) {
    const batch = { attachments: new Set<string>(), imports: new Set<string>() };
    const mine = {
      ids: batch,
      result: new Promise<void>((r) => setTimeout(r, 50)).then(() => {
        if (waiting === mine) waiting = null;
        return send({ attachments: [...batch.attachments], imports: [...batch.imports] });
      }),
    };
    waiting = mine;
  }
  ids.forEach((id) => waiting!.ids[kind].add(id));
  return waiting.result;
}

const SHOWN_IN: Record<Kind, string[]> = {
  attachments: ["attachments"],
  imports: ["statement_imports", "statement_import", "statement_ref", "statement_refs"],
};

/**
 * Checks the Nextcloud files on screen for a new name, in the background: the
 * stored name shows at once and is replaced if the file was renamed. Failing
 * is silent, because the stored name and link are still good.
 */
export function useNextcloudNames(kind: Kind, rowIds: string[]) {
  const qc = useQueryClient();
  const statusFn = useServerFn(getNextcloudStatus);
  const refreshFn = useServerFn(refreshNextcloudNames);
  const ids = [...new Set(rowIds)].sort().slice(0, MAX_IDS);
  const statusQ = useQuery({
    queryKey: ["nextcloud_status"],
    queryFn: () => statusFn(),
    enabled: ids.length > 0,
  });
  useQuery({
    queryKey: ["nextcloud_names", kind, ids],
    enabled: ids.length > 0 && !!statusQ.data?.connected,
    retry: false,
    queryFn: async () => {
      const changed = await refreshTogether((d) => refreshFn({ data: d }), kind, ids);
      if (ids.some((id) => changed[kind].includes(id)))
        for (const key of SHOWN_IN[kind]) qc.invalidateQueries({ queryKey: [key] });
      return null;
    },
  });
}
