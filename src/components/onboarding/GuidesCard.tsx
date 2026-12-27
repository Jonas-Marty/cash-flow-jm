import { Check, X } from "lucide-react";
import { useGuides } from "@/components/onboarding/useGuides";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import { helpUrl } from "@/lib/helpUrl";
import { cn } from "@/lib/utils";

/** The guides as a to-do list on the overview, to start whenever it suits. */
export function GuidesCard() {
  const { t, lang } = useI18n();
  const { items, visible, start, hide } = useGuides();
  if (!visible) return null;
  return (
    <Card>
      <CardContent className="py-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-medium">{t("guides.title")}</h2>
            <p className="text-sm text-muted-foreground">{t("guides.intro")}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-2 -mt-1 h-8 w-8 shrink-0"
            aria-label={t("guides.hide")}
            title={t("guides.hide")}
            onClick={() => void hide()}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <ul className="mt-2 divide-y">
          {items.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-2.5">
              <span
                aria-hidden
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                  g.done && "border-success bg-success text-white",
                )}
              >
                {g.done && <Check className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn("block text-sm font-medium", g.done && "text-muted-foreground")}
                >
                  {t(`guides.${g.id}.title`)}
                  {g.done && <span className="font-normal"> · {t("guides.done")}</span>}
                </span>
                {!g.done && (
                  <span className="block text-xs text-muted-foreground">
                    {t(`guides.${g.id}.body`)}
                  </span>
                )}
              </span>
              {!g.done && (
                <Button type="button" size="sm" onClick={() => start(g.id)}>
                  {t("guides.start")}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <a
          href={helpUrl(lang, "videos")}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-sm text-primary underline underline-offset-2"
        >
          {t("guides.videos")}
        </a>
      </CardContent>
    </Card>
  );
}
