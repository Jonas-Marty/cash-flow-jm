---
title: "Öffentliche API"
description: "Buchungen von aussen einliefern und dein Kontenbuch auslesen — Token, Idempotenz und die Grenzen, die du kennen solltest, bevor du ein Skript schreibst."
sidebar:
  icon: plug
---

Unter `/api/public/*` liegt eine REST-Schnittstelle, mit der ein Skript, ein Automatisierungsdienst oder eine App Buchungen einliefern und dein Kontenbuch lesen kann. So kommen die Zeilen von [FinReader](/finreader) in die App.

**Die Endpunkte selbst stehen hier bewusst nicht.** Sie sind in einer OpenAPI-Datei beschrieben, die aus dem Code erzeugt wird und damit immer aktuell ist — eine Abschrift hier wäre in einem Monat falsch. Zum Ausprobieren:

- **Swagger UI:** [cash-flow.wi-wo.ch/api/public/docs](https://cash-flow.wi-wo.ch/api/public/docs)
- **Rohe Spezifikation:** `/api/public/openapi`

Auf dieser Seite steht das, was in der Spezifikation nicht steht und sich auch nicht ändert.

## Anmeldung [#authentication]

Ein Token erstellst du unter **Einstellungen → API-Tokens**. Es wird **einmal** angezeigt; danach liegt nur noch ein Hash davon in der Datenbank, und niemand — auch die betreibende Person nicht — kann es dir noch einmal zeigen. Verloren heisst neu ausstellen.

Mitschicken als Bearer-Token:

```
Authorization: Bearer cfjm_dein-token
```

## Was ein Token darf [#no-scopes]

Das wählst du beim Erstellen, zusammen mit der Gültigkeitsdauer, und kannst es später in der Liste der Tokens ändern. Jede Stufe enthält die darüber:

| Stufe | Darf |
| --- | --- |
| **Lesen** | alles in deinem Account nachschauen |
| **Lesen und vorschlagen** | auch offene Buchungen einliefern und Beträge für wiederkehrende Rechnungen; ein Agent kann offene Buchungen auch ändern und ablehnen |
| **Lesen und buchen** | auch direkt buchen; über einen Agenten auch Offenes, fällige Zahlungen und Auszugszeilen buchen, Rückzahlungen verknüpfen und wiederkehrende Regeln anlegen |
| **Alles** | über einen Agenten auch Gebuchtes, Regeln, Budgets, Konten, Kategorien und Scopes ändern und löschen; über die API auch offene Buchungen löschen, Dateien anhängen, Auszüge erfassen und importieren |

Einen Aufruf, den die Stufe nicht abdeckt, lehnt die API mit Status **403** ab. Tokens aus der Zeit vor den Stufen dürfen alles und laufen nicht ab.

Ein Token sieht immer deinen ganzen Account, auf ein einzelnes Konto lässt es sich nicht beschränken. Leg pro Client ein eigenes an, dann kannst du eines widerrufen, ohne die anderen zu treffen. Widerrufen und Ändern der Stufe wirken beim nächsten Aufruf. Ein Agent muss sich eventuell neu verbinden, damit er Neues sieht. Erlaubst du mehr, gilt das überall, wo du dieses Token eingetragen hast; ist es vielleicht in falsche Hände geraten, leg lieber ein neues an.

## 300 Aufrufe pro Minute [#no-rate-limiting]

Jedes Token darf 300 Aufrufe pro Minute machen. Danach antwortet die API mit Status **429**, und `Retry-After` sagt, wie viele Sekunden du warten sollst.

## Zweimal schicken ist sicher [#idempotency]

Buchungen, die du als *offen* einlieferst, kannst du mit zwei Feldern eindeutig machen:

- `external_source` — wer sie geschickt hat, z. B. `FinReader`
- `external_ref` — deine eigene ID für genau diesen Vorgang

Kommt dieselbe Kombination ein zweites Mal, legt die App **keine zweite Zeile** an. Sie gibt die bestehende zurück, mit `deduplicated: true` und Status **200** statt 201.

Das ist die Rettung für jeden Client mit wackeliger Verbindung: Timeout beim Senden, nochmal schicken, kein Duplikat. Ohne `external_ref` gibt es diesen Schutz nicht — dann ist jeder Aufruf eine neue Buchung.

Eine Ausnahme gibt es: **einen genaueren Ort darfst du nachreichen.** Ein Handy an der Kasse hat oft noch keine brauchbare Position, wenn die Benachrichtigung kommt. Schickst du dieselbe Zeile Sekunden später mit einer deutlich genaueren Messung, ersetzt sie die gespeicherte, und die Antwort enthält `location_updated: true`. Nur solange die Zeile noch offen ist, nur wenn die neue Genauigkeit wirklich besser ist — eine Wiederholung, deren Messung bloss ein paar Meter schwankt, ändert nichts — und nur der Ort. Betrag, Beschreibung und Kategorie bleiben, wie sie ankamen: Das ist, was du beim Prüfen vor dir hast.

Löschen geht über dieselbe Kombination. Eine bereits **bestätigte** Zeile lässt sich nicht mehr löschen (Status 409): daraus ist eine echte Buchung geworden, und die gehört dir, nicht dem Client.

## Buchungen suchen und Dateien verknüpfen [#search-and-attach]

`GET /api/public/transactions` durchsucht deine bestätigten Buchungen nach Zeitraum (Pflicht, höchstens 400 Tage), Betrag, Text und Konto; eine Splitbuchung kommt als ein Eintrag mit der Summe zurück, ihre Teile mit Beschreibung und Betrag stehen in `split_parts`. `POST /api/public/attachments` nimmt eine `external_id` (z. B. die Nextcloud-Datei-ID) entgegen und verknüpft dieselbe Datei mit derselben Buchung nur einmal, ein erneuter Versuch ist also gefahrlos.

## Auszüge importieren [#import-statements]

`POST /api/public/statement-imports` importiert einen Kontoauszug, der in deiner Nextcloud liegt: Du schickst den Pfad, das Konto und eine `external_id`, die Datei holt die App selbst. Mit einer `file_id` findet sie die Datei auch dann, wenn sie bei deinem Nextcloud-Benutzer an einem anderen Ort liegt, etwa in einem geteilten Ordner. Die Antwort kommt sofort mit Status **202**, ausgelesen wird danach; das Ergebnis steht unter [Auszüge](/statements#sent-by-another-app). Dieselbe `external_id` ergibt keinen zweiten Import. War der erste fehlgeschlagen, wird die Datei erneut gelesen.

`POST /api/public/account-matches` sagt, zu welchen Konten die Nummern auf einem Auszug passen. Mit `account_numbers` beim Import merkt sich die App die Nummern für das gewählte Konto.

## Was gebucht wird [#nothing-is-booked]

Eine Buchung an `/api/public/pending-transactions` landet unter **Offen** und wartet. Kategorie, Beschreibung und Notiz können vorgeschlagen werden, von deiner eigenen Historie oder vom KI-Assistenten, aber gebucht wird erst, wenn du bestätigst. Siehe [Offene Buchungen](/screens#pending-pending).

Anders `POST /api/public/transactions`: Das **bucht sofort**. Es braucht ein Token, das buchen darf.

## Den eigenen KI-Agenten verbinden [#agents]

Ein Agent wie Claude Code, Hermes oder OpenCode kann Cash-Flow über MCP benutzen, einen verbreiteten Standard dafür. Die Adresse ist `https://cash-flow.wi-wo.ch/mcp`, angemeldet wird mit einem Token wie oben. Der Agent kann Konten, Budgets, Buchungen, Summen, IOUs, wiederkehrende Regeln, offene Buchungen und importierte Auszüge nachschauen. Je nach Token kann er auch Buchungen vorschlagen oder buchen. Er kann Rückzahlungen mit einer Ausgabe verknüpfen und mit *Lesen und buchen* wiederkehrende Regeln anlegen. Mit *Alles* kann er auch Gebuchtes ändern, aufteilen und löschen, Verknüpfungen lösen, Regeln ändern oder beenden, Budgets setzen, Erspartes umbuchen, IOUs abschreiben, importierte Auszüge löschen und Konten, Kategorien, Gruppen und Scopes anlegen, ändern, archivieren oder löschen. Tokens, KI-Verbindungen, Webhooks und die Anmeldung kann er nie ändern.

Ein Beispiel: „Prüf meinen letzten Visa-Auszug auf fehlende Buchungen und schlag sie vor.“ Der Agent vergleicht die Zeilen mit deinen Buchungen und füllt Beschreibung, Kategorie und Tags aus oder schlägt eine vorhandene Buchung als Treffer vor. Du siehst das unter [Auszüge](/statements) und buchst oder bestätigst es dort. Den Auszug musst du vorher importiert haben.

Ein zweites: „Ich habe im Pfadilager für 150 eingekauft, und 12 Leute haben mir je 12 zurückbezahlt. Erfass alles.“ Der Agent schlägt die Ausgabe als rückzahlbar vor und pro Person eine Einnahme. Unter [Offen](/pending) steht bei jeder Einnahme, was sie zurückzahlt. Bestätige sie in beliebiger Reihenfolge, die App verknüpft sie. Was noch fehlt, bleibt bei deinen offenen IOUs. Mit einem Token, das buchen darf, kann der Agent auch Einträge verknüpfen, die du schon früher gebucht hast.

Oder: „Richte mein Handyabo ein, 39 im Monat, immer am 25.“ Das braucht *Lesen und buchen*, weil die Regel später von selbst bucht. Der Agent sagt dir, ob jede Zahlung automatisch gebucht wird oder auf deine Bestätigung wartet, und eine Regel beginnt nie in der Vergangenheit. Ändern oder beenden kannst du sie in den Einstellungen unter *Wiederkehrende Buchungen*, oder du sagst es einem Agenten mit dem Token *Alles*.

### Bevor du einen verbindest [#agent-safety]

- **Was der Agent liest, geht an den Anbieter seines Modells.** Wähle einen, dem du deine Finanzen anvertraust.
- **Fang mit *Lesen* an.** Text in einer Buchung kann von einem Geschäft oder einer Bank stammen und versuchen, einen Agenten in die Irre zu führen, vor allem einen, der auch surfen oder Mails schicken kann.
- **Mit *Lesen und buchen* fragt die App nicht noch einmal nach.** Ein Eintrag mit gleichem Datum, Betrag und Konto wie ein bestehender wird abgelehnt, bis der Agent sagt, dass es ein anderer ist.
- **Mit *Alles* kann er auch löschen, und das lässt sich nicht rückgängig machen.** Riskante Werkzeuge sind für den Agenten als solche markiert, und er ist angewiesen, dir vorher zu sagen, was er ändert, und dein Ja abzuwarten. Ob er sich daran hält, hängt vom Modell ab. Lass in deinem Agenten darum die Rückfrage vor solchen Werkzeugen eingeschaltet. Unter *Einstellungen → Audit-Log* steht, was er geändert hat, mit den alten Werten.

### Einrichten [#agent-setup]

Leg zuerst unter *Einstellungen → API-Tokens* ein Token an und richte dann deinen Agenten ein:

#### Claude Code [#agent-claude-code]

```
claude mcp add --transport http cash-flow https://cash-flow.wi-wo.ch/mcp \
  --header "Authorization: Bearer cfjm_dein-token"
```

#### Hermes Agent [#agent-hermes]

Hermes fragt, ob der Server eine Anmeldung braucht, dann nach dem Token, und zeigt danach die gefundenen Werkzeuge:

```
hermes mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp --auth header
```

Oder von Hand: das Token als `CASH_FLOW_TOKEN=cfjm_dein-token` in `~/.hermes/.env` und das hier in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  cash-flow:
    url: "https://cash-flow.wi-wo.ch/mcp"
    headers:
      Authorization: "Bearer ${CASH_FLOW_TOKEN}"
```

`hermes mcp test cash-flow` prüft die Verbindung. In einem laufenden Chat lädt `/reload-mcp` den neuen Server.

#### OpenCode [#agent-opencode]

In `opencode.json`, mit dem Token in der Umgebungsvariable `CASH_FLOW_TOKEN`:

```json
{
  "mcp": {
    "servers": {
      "cash-flow": {
        "type": "remote",
        "url": "https://cash-flow.wi-wo.ch/mcp",
        "oauth": false,
        "headers": { "Authorization": "Bearer {env:CASH_FLOW_TOKEN}" }
      }
    }
  }
}
```

Die Variable muss es nur für deinen eigenen Benutzer geben. Unter Windows setzt du sie mit `setx CASH_FLOW_TOKEN "cfjm_dein-token"` und öffnest danach ein neues Terminal. Ohne Variable: Leg das Token in eine Datei und schreib `{file:~/.secrets/cash-flow}` statt `{env:CASH_FLOW_TOKEN}`.

#### OpenClaw [#agent-openclaw]

```
openclaw mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp \
  --transport streamable-http --header "Authorization=Bearer cfjm_dein-token"
```

Lass `--transport` nicht weg: Sonst nimmt OpenClaw eine ältere Verbindungsart, die Cash-Flow nicht anbietet.

#### Codex [#agent-codex]

Das Token steht in der Umgebungsvariable `CASH_FLOW_TOKEN`:

```
codex mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp \
  --bearer-token-env-var CASH_FLOW_TOKEN
```

#### Gemini CLI [#agent-gemini]

```
gemini mcp add --scope user --transport http \
  --header "Authorization: Bearer cfjm_dein-token" \
  cash-flow https://cash-flow.wi-wo.ch/mcp
```

Gemini CLI verbindet sich nur in Ordnern, die du als vertrauenswürdig markiert hast.

#### Andere Agenten [#agent-other]

Es geht jeder Agent, der sich über HTTP („Streamable HTTP“) mit einem MCP-Server verbinden und einen eigenen Header mitschicken kann. Er braucht die Adresse oben und den Header `Authorization: Bearer cfjm_dein-token`.

Agenten, die statt eines Tokens eine Anmeldeseite brauchen, etwa die Claude-App und ChatGPT, lassen sich noch nicht verbinden.

## Drei Endpunkte gehören dem Betrieb [#operator-endpoints]

`/api/public/metrics`, `/api/public/prune-audit` und `/api/public/process-recurring` nehmen **kein** persönliches Token, sondern ein Server-Geheimnis aus den Umgebungsvariablen. Sie sind für Cronjobs und Monitoring gedacht, nicht für Clients; ist die Variable nicht gesetzt, antworten sie mit 503 statt offen zu stehen. Details stehen im [README des Projekts](https://github.com/Jonas-Marty/cash-flow-jm#6-observability).

## Wenn etwas schiefgeht [#errors]

Fehler kommen als JSON, `{"error": "..."}`. Bei ungültigen Feldern liegt unter `details` dazu, welches Feld warum abgelehnt wurde. Interne Datenbankfehler werden protokolliert, aber nicht ausgeliefert — im Log der Instanz steht mehr als in der Antwort.
