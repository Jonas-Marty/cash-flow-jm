import * as React from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins } from "lucide-react";

import { fetchForeignAccounts, fillMissingValues } from "@/lib/baseValues";
import { fetchSettings } from "@/lib/finance";
import { useI18n } from "@/i18n";

/** Pages whose figures are off while foreign bookings still count 1:1. */
const SHOWN_ON = ["/", "/envelopes", "/scopes"];

/**
 * Says when foreign bookings wait to be converted, and quietly fetches the day
 * rates that bookings saved without the form (recurring, API) lack.
 */
export function ForeignValuesBanner() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const accountsQ = useQuery({ queryKey: ["foreign_accounts"], queryFn: fetchForeignAccounts });
  const main = settingsQ.data?.currency_code;

  React.useEffect(() => {
    if (!main || !accountsQ.data) return;
    void fillMissingValues(accountsQ.data, main, qc).catch(() => {
      /* non-fatal: the guess stays and the next load tries again */
    });
  }, [main, accountsQ.data, qc]);

  if (!SHOWN_ON.includes(pathname) || !accountsQ.data?.some((a) => !a.converted)) return null;
  return (
    <div className="mb-4 flex items-start gap-3 rounded-md border border-warning/60 bg-warning/10 p-3 text-sm">
      <Coins className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
      <p>
        {t("base.banner", { main: main ?? "CHF" })}{" "}
        <Link to="/currencies" className="font-medium underline underline-offset-2">
          {t("base.review")}
        </Link>
      </p>
    </div>
  );
}
