import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n";
import {
  ACCOUNT_NUMBERS_MAX,
  cleanAccountNumber,
  numberHolder,
  sameAccountNumber,
} from "@/lib/accountNumbers";
import type { Account } from "@/lib/finance";

/** The numbers an account's statements print, added one at a time. */
export function AccountNumbersField({
  account,
  accounts,
  value,
  onChange,
}: {
  account: { id: string; currency_code: string };
  accounts: Account[];
  value: string[];
  onChange: (numbers: string[]) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const add = () => {
    if (!draft.trim() || value.length >= ACCOUNT_NUMBERS_MAX) return;
    const number = cleanAccountNumber(draft);
    if (!number) return setError(t("settings.account_numbers.invalid"));
    if (value.some((own) => sameAccountNumber(own, number)))
      return setError(t("settings.account_numbers.known"));
    const others = accounts.map((a) => ({ ...a, statement_numbers: a.statement_numbers ?? [] }));
    const holder = numberHolder(others, account, number);
    if (holder) return setError(t("settings.account_numbers.taken", { name: holder.name }));
    onChange([...value, number]);
    setDraft("");
    setError(null);
  };

  return (
    <div>
      <Label htmlFor="account-number" className="mb-1 block text-xs text-muted-foreground">
        {t("settings.account_numbers")}
      </Label>
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {value.map((n) => (
            <li
              key={n}
              className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 pr-1 text-sm tabular-nums"
            >
              {n}
              <button
                type="button"
                className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                aria-label={t("settings.account_numbers.remove", { number: n })}
                onClick={() => onChange(value.filter((x) => x !== n))}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          id="account-number"
          autoComplete="off"
          placeholder="CH93 0076 2011 6238 5295 7"
          value={draft}
          aria-invalid={!!error}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
          // Pressing Save with a number still in the field should keep it.
          onBlur={add}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!draft.trim() || value.length >= ACCOUNT_NUMBERS_MAX}
          onClick={add}
        >
          {t("settings.account_numbers.add")}
        </Button>
      </div>
      {error && <p className="mt-1 text-sm text-destructive">{error}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{t("settings.account_numbers.hint")}</p>
    </div>
  );
}
