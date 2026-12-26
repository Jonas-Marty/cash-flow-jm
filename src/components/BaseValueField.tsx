import * as React from "react";
import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatAmountInput } from "@/lib/amountInput";
import type { BaseSuggestion } from "@/lib/baseValues";
import { useI18n } from "@/i18n";

/**
 * What a booking in a foreign currency counts for in the main currency. The
 * suggestion follows the rules in architecture §3.14; a typed value wins.
 */
export function BaseValueField({
  currency,
  mainCode,
  mainSymbol,
  amount,
  suggestion,
  typed,
  onChange,
  onAutomatic,
  linked,
  split = false,
}: {
  currency: string;
  mainCode: string;
  mainSymbol: string;
  amount: number;
  suggestion: BaseSuggestion | null;
  /** What the user typed; null while the suggestion applies. */
  typed: string | null;
  onChange: (v: string | null) => void;
  /** Drop a typed or stored value and follow the rules again. */
  onAutomatic: () => void;
  /** The income repays expenses: it takes their rate, nothing to type. */
  linked: boolean;
  /** The value is for all lines of a split together. */
  split?: boolean;
}) {
  const { t } = useI18n();
  if (!suggestion) return null;

  if (!suggestion.converted) {
    return (
      <p className="rounded-md border border-warning/60 bg-warning/10 p-3 text-xs">
        {t("base.not_converted", { cur: currency, main: mainCode })}{" "}
        <Link to="/currencies" className="font-medium underline underline-offset-2">
          {t("base.review")}
        </Link>
      </p>
    );
  }
  if (linked) {
    return (
      <p className="rounded-md border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
        {t("base.hint.linked", { main: mainCode })}
      </p>
    );
  }

  const suggested = suggestion.base != null ? Number(suggestion.base) : null;
  const value = typed != null ? Number(typed.replace(",", ".")) : suggested;
  const rate = value != null && Number.isFinite(value) && amount > 0 ? value / amount : null;
  const source = typed != null ? "manual" : (suggestion.source ?? "manual");
  return (
    <div className="rounded-md border border-dashed border-border/60 p-3">
      <Label htmlFor="base-value" className="mb-1 block text-xs">
        {t("base.label", { main: mainCode })}
      </Label>
      <div className="flex items-center gap-2">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{mainSymbol}</span>
        <Input
          id="base-value"
          inputMode="decimal"
          placeholder="0.00"
          value={typed ?? (suggested != null ? suggested.toFixed(2) : "")}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ""))}
          onBlur={() => {
            if (typed == null) return;
            onChange(typed.trim() === "" ? null : formatAmountInput(typed));
          }}
          className="tabular-nums"
        />
        {source === "manual" && (
          <Button type="button" variant="ghost" size="sm" className="text-xs" onClick={onAutomatic}>
            {t("base.automatic")}
          </Button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {t(`base.hint.${source}`, { main: mainCode })}
        {rate != null && ` 1 ${currency} = ${rate.toFixed(4)} ${mainCode}`}
        {split && ` ${t("base.hint.split")}`}
      </p>
    </div>
  );
}
