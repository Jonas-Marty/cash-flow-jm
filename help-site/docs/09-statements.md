---
title: "Auszüge importieren"
description: "Einen Auszug als PDF, Bild oder CSV hochladen, die Zeilen gegen dein Kontenbuch abgleichen und sehen, was fehlt, doppelt ist oder falsch gebucht wurde."
sidebar:
  icon: file-text
---

Die KI liest die Zeilen aus, danach vergleicht die App sie mit deinen Buchungen und zeigt Fehlendes, Doppeltes oder falsch Gebuchtes.

## Welche Dateitypen kann ich hochladen? [#which-file-types-can-i-upload]

- **PDF** — der digitale Auszug der Bank. Der Text wird lokal extrahiert, nur der Text geht an deinen KI-Endpoint.
- **Bilder** — PNG, JPEG, WebP oder GIF, z. B. ein **Foto oder Screenshot** eines Papierauszugs oder der Banking-App. Das Bild wird als Bild an den KI-Endpoint geschickt — die Verbindung für *Auszug auslesen* muss also Vision unterstützen.

Ein gescanntes PDF ohne Textebene kann nicht gelesen werden — mach stattdessen ein Foto/Screenshot davon und lade dieses als Bild hoch.

## Wie importiere ich einen Auszug? [#how-do-i-import-one]

1. **Auszug-Import** öffnen und das passende **Konto** wählen.
2. Datei wählen (PDF, CSV oder Bild) — vom Gerät oder, wenn Nextcloud verbunden ist, über **Oder aus Nextcloud wählen**. Eine Datei aus Nextcloud holt der Server direkt ab; die App speichert keine Kopie, sondern einen Link darauf.
3. Wenn du willst, einen **Namen** vergeben. Ohne Namen zeigt die App den Dateinamen. Den Namen änderst du später über den Stift neben dem geöffneten Import; leer gespeichert gilt wieder der Dateiname. Benennst du die Datei in Nextcloud um, zieht der Dateiname nach, sobald du die Auszüge öffnest; ein eigener Name bleibt.
4. **Datumstoleranz** setzen (Standard 3 Tage) — Buchungsdaten in App und Bank stimmen selten exakt überein.
5. **Beträge invertieren** aktivieren, wenn der Auszug Ausgaben positiv darstellt (bei Kreditkarten üblich).
6. Import starten: Die KI extrahiert die Zeilen, danach vergleicht ein deterministischer Abgleich sie mit deinen Buchungen.

## Wie kommt ein Auszug von selbst hierher? [#sent-by-another-app]

Ein Programm mit deinem [API-Token](/api) kann einen Auszug schicken, der schon in deiner Nextcloud liegt. Der Import erscheint sofort mit **Wird ausgelesen**, die Zeilen folgen im Hintergrund; das kann ein paar Minuten dauern. Schlägt das Auslesen fehl, steht der Grund beim Import, und **Nochmals versuchen** startet es erneut. Dieselbe Datei wird nur einmal importiert.

Zu welchem Konto ein Auszug gehört, erkennt die App an den **Nummern auf Auszügen**. Du findest sie unter **Einstellungen → Konten** beim Bearbeiten eines Kontos: IBAN, Kontonummer oder Kartennummer, so wie sie gedruckt ist. Eine teilweise verdeckte Kartennummer genügt, und von einer vollständigen speichert die App nur die ersten sechs und die letzten vier Ziffern. Dieselbe Nummer darf bei zwei Konten stehen, wenn sich ihre Währungen unterscheiden. Wählst du im anderen Programm ein Konto aus, merkt sich die App die Nummern des Auszugs dort.

## Wie funktioniert der Abgleich? [#how-does-matching-work]

Der Abgleich passiert im Code, nicht in der KI:
- **Betrag muss auf den Rappen stimmen.** Splits werden vorher pro Split-Gruppe summiert.
- **Datum** muss im Toleranzfenster liegen.
- **Textähnlichkeit** sortiert nur die Kandidaten und entscheidet *exakt* vs. *wahrscheinlich* — sie erzeugt nie allein einen Treffer.
- Jede Buchung kann **höchstens einmal** zugeordnet werden, gleiche Beträge werden also nie doppelt gematcht.

## Welche Auszüge sind noch offen? [#which-statements-are-done]

Unter **Importe** zeigt ein Ring neben jedem Auszug, wie weit du bist. Er ist ganz grün, sobald jede Zeile zugeordnet oder ignoriert ist. Der rote Teil ist der Anteil der noch offenen Zeilen: fehlende und wahrscheinliche, die du noch nicht bestätigt hast.

## Was bedeuten die Gruppen im Ergebnis? [#what-do-the-result-groups-mean]

- **Fehlend** — steht im Auszug, fehlt in der App. Mit einem Klick anlegen (Add-Formular ist vorausgefüllt). In der Tabelle schlagen Beschreibung und Tags beim Tippen vor, was du schon verwendet hast.
- **Wahrscheinlich** — vermuteter Treffer; bestätigen oder zurücksetzen.
- **Zugeordnet** — exakte Treffer, nichts zu tun.
- **Ignoriert** — Zeilen, die du als irrelevant markiert hast (Gebühren, Saldovorträge).
- **Nicht im Auszug** — Buchungen in der App im Auszugszeitraum, die der Auszug nicht enthält: meist Duplikat, falsches Datum oder falsches Konto.

Ein Klick auf den unterstrichenen Titel öffnet die Buchung dahinter zum Ansehen oder Bearbeiten; Speichern und Abbrechen führen zum selben Auszug zurück. Fehlende und ignorierte Zeilen haben keine Buchung.

## Wer hat mir zurückgezahlt? [#repayments]

Du hast für die Gruppe bezahlt, und die anderen überweisen dir ihren Anteil. Ist die Ausgabe als _rückzahlbar_ markiert und noch offen, schlägt die App vor, welche Eingänge dazugehören, und sagt warum: der Name der Person, die dir etwas schuldet, derselbe Betrag wie bei anderen, die schon gezahlt haben, oder was die KI im Text gelesen hat.

- **Verknüpfen** kreuzt die Zeile an und zeigt **Zahlt beim Buchen zurück: …**. Gebucht ist noch nichts; verknüpft wird zusammen mit der Buchung, über **Ausgewählte buchen** oder **Erfassen**. Die Zeile übernimmt die Kategorie der Ausgabe, ausser du hast eine andere gewählt.
- **Alle verknüpfen** erscheint, wenn zwei oder mehr Zahlungen zur selben Ausgabe passen, und zeigt, was danach noch offen ist.
- **Andere Ausgabe wählen** und **Mit Ausgabe verknüpfen** zeigen alle offenen Ausgaben in der Währung des Kontos.
- **Jetzt verknüpfen** gilt für Zahlungen, die schon gebucht sind; die Verknüpfung entsteht sofort.
- **×** verwirft einen Vorschlag. **Neu abgleichen** sucht noch einmal.

Verknüpft wird höchstens, was noch offen ist. Ohne deinen Tipp wird nichts verknüpft.

## Was wird an den KI-Provider gesendet? [#what-is-sent-to-my-ai-provider]

Das hängt vom Dateityp ab. **CSV und TSV werden vollständig lokal gelesen — dabei geht gar nichts an einen Provider.** Bei einem PDF wird die enthaltene Textebene ausgelesen und in Stücken verschickt; bei einem Bild das Bild selbst.

Danach läuft automatisch ein zweiter Durchgang, der Zeilen zu kategorisieren versucht, die der Abgleich keiner Buchung zuordnen konnte. Dieser Durchgang schickt zusätzlich einen **Überblick über dein Kontenbuch** mit — Konten, Kategorien und deine jüngsten Buchungen —, weil er ohne diesen Kontext nicht raten kann, wohin eine Zeile gehört. Der Abgleich selbst läuft ohne KI auf dem Server.

Hast du offene rückzahlbare Ausgaben, gehen die Eingänge, die sich nicht aus deinen Buchungen erklären lassen, zusammen mit diesen Ausgaben mit, **samt den Namen der Personen, die dir etwas schulden**, um Rückzahlungen zu finden. Kontonummern in den Texten werden vorher unkenntlich gemacht. Das gilt auch für CSV-Dateien.

Verbindungen wählst du unter **Einstellungen → KI-Assistent**, getrennt für *Auszug auslesen* und *Zeilen kategorisieren*; der übliche Fallback auf die nächste aktive Verbindung gilt.
