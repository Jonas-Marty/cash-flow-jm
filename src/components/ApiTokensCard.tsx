import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Trash2, Copy } from "lucide-react";
import { useI18n } from "@/i18n";
import { format } from "date-fns";
import { useDateFormat } from "@/lib/dateFormat";
import { helpUrl } from "@/lib/helpUrl";
import { isExpired, TOKEN_ACCESS, TOKEN_LIFETIMES, type TokenAccess } from "@/lib/tokenAccess";
import {
  listApiTokens,
  createApiToken,
  revokeApiToken,
  setApiTokenAccess,
  deleteApiToken,
} from "@/utils/api-tokens.functions";

const isActive = (tok: { revoked_at: string | null; expires_at: string | null }) =>
  !tok.revoked_at && !isExpired(tok.expires_at);

export function ApiTokensCard() {
  const { t, lang } = useI18n();
  const dateFormat = useDateFormat();
  const fmt = (iso: string) => format(new Date(iso), dateFormat);
  const qc = useQueryClient();
  const list = useServerFn(listApiTokens);
  const create = useServerFn(createApiToken);
  const revoke = useServerFn(revokeApiToken);
  const changeAccess = useServerFn(setApiTokenAccess);
  const del = useServerFn(deleteApiToken);

  const q = useQuery({ queryKey: ["api_tokens"], queryFn: () => list() });
  const [name, setName] = React.useState("");
  const [access, setAccess] = React.useState<TokenAccess>("read");
  const [lifetime, setLifetime] = React.useState<number | null>(90);
  const [newToken, setNewToken] = React.useState<string | null>(null);

  const onCreate = async () => {
    if (!name.trim()) return;
    try {
      const r = await create({ data: { name: name.trim(), access, expires_in_days: lifetime } });
      setNewToken(r.raw_token);
      setName("");
      qc.invalidateQueries({ queryKey: ["api_tokens"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const onAccess = async (tok: { id: string; name: string; access: string }, next: TokenAccess) => {
    const more = TOKEN_ACCESS.indexOf(next) > TOKEN_ACCESS.indexOf(tok.access as TokenAccess);
    const question = `${t("apitokens.confirm_more", { name: tok.name })}\n\n${t(`apitokens.access_hint.${next}`)}`;
    if (more && !confirm(question)) return;
    try {
      await changeAccess({ data: { id: tok.id, access: next } });
      toast.success(t("apitokens.access_changed"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
    qc.invalidateQueries({ queryKey: ["api_tokens"] });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("apitokens.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">{t("apitokens.intro")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="token-name" className="text-xs">
              {t("apitokens.name")}
            </Label>
            <Input
              id="token-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="OpenCode"
            />
          </div>
          <div>
            <Label htmlFor="token-access" className="text-xs">
              {t("apitokens.access")}
            </Label>
            <Select value={access} onValueChange={(v) => setAccess(v as TokenAccess)}>
              <SelectTrigger id="token-access">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                {TOKEN_ACCESS.map((a) => (
                  <SelectItem key={a} value={a} hint={t(`apitokens.access_hint.${a}`)}>
                    {t(`apitokens.access.${a}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="token-lifetime" className="text-xs">
              {t("apitokens.lifetime")}
            </Label>
            <Select
              value={String(lifetime)}
              onValueChange={(v) => setLifetime(v === "null" ? null : Number(v))}
            >
              <SelectTrigger id="token-lifetime">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOKEN_LIFETIMES.map((d) => (
                  <SelectItem key={String(d)} value={String(d)}>
                    {d == null ? t("apitokens.never") : t("apitokens.days", { n: d })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(`apitokens.access_hint.${access}`)}{" "}
          <a
            className="underline"
            href={helpUrl(lang, "api", "no-scopes")}
            target="_blank"
            rel="noreferrer"
          >
            {t("apitokens.access_help")}
          </a>
        </p>
        <Button size="sm" onClick={onCreate} disabled={!name.trim()}>
          {t("apitokens.create")}
        </Button>
        {newToken && (
          <div className="rounded-md border border-yellow-500/40 bg-yellow-500/5 p-3">
            <p className="text-xs font-medium">{t("apitokens.shown_once")}</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
                {newToken}
              </code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard.writeText(newToken);
                  toast.success(t("apitokens.copied"));
                }}
              >
                <Copy className="h-3 w-3" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNewToken(null)}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        )}
        <ul className="divide-y rounded-md border">
          {(q.data?.tokens ?? []).length === 0 && (
            <li className="px-3 py-2 text-xs text-muted-foreground">{t("apitokens.empty")}</li>
          )}
          {(q.data?.tokens ?? []).map((tok) => (
            <li key={tok.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-40">
                <span className="block truncate">{tok.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {[
                    !isActive(tok) && t(`apitokens.access.${tok.access as TokenAccess}`),
                    tok.expires_at && t("apitokens.expires", { date: fmt(tok.expires_at) }),
                    tok.last_used_at
                      ? t("apitokens.last_used", { date: fmt(tok.last_used_at) })
                      : t("apitokens.never_used"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {isActive(tok) && (
                <Select
                  value={tok.access}
                  onValueChange={(v) => void onAccess(tok, v as TokenAccess)}
                >
                  <SelectTrigger
                    className="h-8 w-44 text-xs"
                    aria-label={t("apitokens.access_of", { name: tok.name })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end" className="max-w-[min(24rem,calc(100vw-2rem))]">
                    {TOKEN_ACCESS.map((a) => (
                      <SelectItem key={a} value={a} hint={t(`apitokens.access_hint.${a}`)}>
                        {t(`apitokens.access.${a}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {!tok.revoked_at && isExpired(tok.expires_at) && (
                <span className="text-[10px] uppercase text-destructive">
                  {t("apitokens.expired")}
                </span>
              )}
              {tok.revoked_at && (
                <span className="text-[10px] uppercase text-destructive">
                  {t("apitokens.revoked")}
                </span>
              )}
              {!tok.revoked_at && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await revoke({ data: { id: tok.id } });
                      qc.invalidateQueries({ queryKey: ["api_tokens"] });
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  {t("apitokens.revoke")}
                </Button>
              )}
              <button
                onClick={async () => {
                  if (!confirm(t("apitokens.confirm_delete"))) return;
                  try {
                    await del({ data: { id: tok.id } });
                    qc.invalidateQueries({ queryKey: ["api_tokens"] });
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e));
                  }
                }}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t("apitokens.endpoint_hint", { url: `${window.location.origin}/mcp` })}{" "}
          <a
            className="underline"
            href={helpUrl(lang, "api", "agents")}
            target="_blank"
            rel="noreferrer"
          >
            {t("apitokens.help")}
          </a>
        </p>
      </CardContent>
    </Card>
  );
}
