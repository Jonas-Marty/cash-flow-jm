import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/i18n";
import type { DemoLogin } from "@/lib/demoLogin";
import { listDemoLogins, startDemoLogin } from "@/utils/demoLogin.functions";

const LABELS: Record<DemoLogin, { name: string; hint: string }> = {
  "lea@demo.invalid": { name: "Lea", hint: "auth.demo.lea" },
  "max@demo.invalid": { name: "Max", hint: "auth.demo.max" },
  "admin@demo.invalid": { name: "Admin", hint: "auth.demo.admin" },
  "neu@demo.invalid": { name: "Neu", hint: "auth.demo.new" },
};

/** One-click sign-in as a demo user. The server offers them on dev only. */
export function DemoLogins() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const loginsQ = useQuery({ queryKey: ["demo_logins"], queryFn: () => listDemoLogins() });

  const onLogin = async (email: DemoLogin) => {
    setBusy(true);
    try {
      const { tokenHash } = await startDemoLogin({ data: { email } });
      // Query keys do not name the user: drop what the previous one loaded.
      qc.clear();
      const { error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
      if (error) throw error;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!loginsQ.data?.length) return null;
  return (
    <div className="mt-4 space-y-2" data-testid="demo-logins">
      <div className="text-center text-xs uppercase text-muted-foreground">
        {t("auth.demo.title")}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {loginsQ.data.map((email) => (
          <Button
            key={email}
            type="button"
            variant="outline"
            className="h-auto flex-col gap-0 whitespace-normal py-2"
            disabled={busy}
            onClick={() => onLogin(email)}
          >
            <span>{LABELS[email].name}</span>
            <span className="text-xs font-normal text-muted-foreground">
              {t(LABELS[email].hint)}
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}
