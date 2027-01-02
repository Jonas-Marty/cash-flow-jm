---
title: "Bildschirme"
description: "Was jede Hauptseite der App zeigt und wofür du sie benutzt — von der Übersicht über die Budgets bis zum Abgleich und den Einstellungen."
sidebar:
  icon: layout-dashboard
---

## Übersicht (/) [#dashboard]

Deine Startseite. Zeigt Kontosalden (Aktiva / Passiva), Monats-Budget, offene IOUs (nach Person gruppiert), zu bestätigende Buchungen, anstehende wiederkehrende Posten, Top-Buchungen, Tages-Heatmap und Trends. Jede Karte führt zur passenden Detailseite.

## Buchungen (/transactions) [#transactions-transactions]

Die vollständige Liste. Filter nach Datum, Konto, Kategorie, Typ, Scope oder Tag. Der Betragsfilter versteht Operatoren wie `>100`, `<=50`, `10-30` oder `=42`. Zeile antippen zum Bearbeiten oder Löschen.

Neben der Anzahl Ergebnisse steht die **Summe** der gefilterten Buchungen, neben *ausgewählt* die der angekreuzten: Einnahmen minus Ausgaben. Umbuchungen zwischen deinen Konten zählen nicht. Buchungen in Fremdwährung zählen mit ihrem gespeicherten Wert in der Hauptwährung; haben sie noch keinen, steht ihre Summe separat in ihrer Währung.

Die Leiste unten zeigt ausserdem den Durchschnitt der angekreuzten Buchungen und, wenn beides dabei ist, Einnahmen und Ausgaben einzeln. Einen ganzen Bereich kreuzt du an, indem du die erste Zeile ankreuzt und dann bei der letzten **Shift** gedrückt hältst.

Umbuchungen zwischen deinen Konten sind in der Tabelle markiert: statt eines Budgets steht *Umbuchung*, die Kontospalte zeigt Quelle → Ziel, und kommt auf dem Zielkonto ein anderer Betrag an (etwa in einer anderen Währung), steht er neben dem Betrag.

## Neu (/add) [#add-add]

<video controls playsinline preload="none" width="1920" height="1080" style="width:100%;height:auto;border-radius:12px" poster="/videos/clip-2-ausgabe-erfassen.jpg" src="/videos/clip-2-ausgabe-erfassen.mp4" aria-label="Video: Ausgabe erfassen"><track kind="subtitles" srclang="de" label="Deutsch" src="/videos/clip-2-ausgabe-erfassen.vtt"></video>

Formular für neue Buchungen. Typ (Ausgabe / Einnahme / Übertrag), Betrag, Datum, Konto und Kategorie. Optional: Gegenpartei, Scope, Tags, Anhänge, Notizen und das *erstattungsfähig*-Flag für IOUs. Vorschläge füllen Felder automatisch.

Die Karte **Auswirkung** zeigt, was Speichern verändert, bevor du speicherst: Kontosaldo, Vermögen, das Budget der Kategorie (verbleibend oder angespart) und, wenn Schulden im Spiel sind, was dir jemand schuldet oder du jemandem schuldest, samt dem, was eine Rückzahlung begleicht. Die Zahlen rechnet die Datenbank in einem Probelauf aus, und es erscheint nur, was sich bewegt. Fällt eine Buchung in einen abgeschlossenen Monat, bekommt dieser Monat eine eigene Zeile und darunter, eingerückt, den Restbetrag, der dadurch anders in sein Sparziel fliesst.

Beim **Bearbeiten** hat die Karte zwei Blöcke: **Diese Änderung** ist, was Speichern gegenüber dem jetzigen Stand bewirkt (vor der ersten Änderung *Noch keine Änderung*), **Diese Buchung** ist ihr ganzer Effekt, als würdest du sie neu erfassen. Kennt die App den Grund, warum so nicht gespeichert werden kann, steht er statt der Zahlen da, und Speichern wartet. Lässt sich die Auswirkung aus einem anderen Grund nicht berechnen, liegt das meist an der App: Speichern geht trotzdem.

**In mehrere Positionen aufteilen** macht aus einer Belastung mehrere Zeilen, zum Beispiel wenn du einen Teil zurückbekommst. **50/50** füllt beide Zeilen mit der Hälfte des Betrags; bei mehr Zeilen verteilt die Schaltfläche ihn gleichmässig. Ein Rappen, der nicht aufgeht, kommt auf die erste Zeile. Änderst du den Gesamtbetrag, rechnen die Zeilen mit, bis du selbst einen Betrag in eine Zeile schreibst. Neben jedem Betragsfeld steht, was noch übrig ist; ein Tipp auf **+ Rest** schlägt es dieser Zeile zu.

Bei einer **Umbuchung** in derselben Währung kannst du **Mehr erhalten als bezahlt** wählen, etwa für eine Geschenkkarte über 1000, die 960 gekostet hat. Du gibst den erhaltenen Betrag ein und wählst, an welches Budget mit Übertrag der Mehrwert geht. Weniger erhalten als bezahlt geht nicht: Diese Differenz ist eine Gebühr und wird als eigene Buchung erfasst.

Eine andere App kann dieses Formular schon ausgefüllt öffnen, etwa der AI Document Router bei einem Dokument ohne passende Buchung. Beim Speichern schliesst sich der Tab, und du bist zurück in dieser App, die die neue Buchung auswählt. Hast du das Formular aus einer installierten App geöffnet, bleibt der Tab eventuell offen; gespeichert ist die Buchung trotzdem.

## Budgets (/envelopes) [#envelopes-envelopes]

Monatsansicht deiner Umschläge, so kompakt, dass du auf einen Blick siehst, wo du im Plan bist. Mit den Pfeilen wechselst du den Monat, über den Monatsnamen wählst du direkt einen aus. Rollover und Sweep-Ziele konfigurierst du in **Einstellungen → Sparen & Sweeps**.

**Oben** stehen vier Kennzahlen:
- **Ausgaben Monatsbudgets** — ausgegeben (inkl. offener wiederkehrender Buchungen) von geplant, nur für Umschläge ohne Übertrag.
- **Übrig** — was auf diesen Umschlägen noch übrig ist. Umschläge mit Übertrag (↻) zählen hier bewusst nicht mit: Geld, das über Monate für eine Rechnung angespart wird, würde sonst jeden Monat als „übrig“ erscheinen.
- **Status** — wie viele Umschläge **überzogen** sind, oder *alles im Plan*.
- **Einnahmen** — erhalten von erwartet.

Darunter zeigt ein Balken den ganzen Monat. Ist der Plan nicht ausgeglichen — die Budgets verteilen weniger oder mehr als das Einnahmenziel —, steht der Unterschied darunter: Er landet in bzw. fehlt in *Nicht zugeordnet*.

**Jeder Umschlag ist eine Zeile** in seiner Gruppe (Einnahmen zuerst, dann in der Reihenfolge aus den Einstellungen): links der Status, in der Mitte der Balken, rechts was übrig ist oder um wie viel er überzogen ist. Eine Gruppe wird rot, sobald ein Umschlag darin überzogen ist, und grün, wenn alle aufgebraucht sind. Auf dem Handy ersetzt ein Ring den Balken.
- Ein Umschlag mit Übertrag zeigt *von Plan ± Übertrag ↻*: Was aus früheren Monaten übrig blieb (oder fehlt), zählt mit.
- Spar-Umschläge zeigen keinen Balken, sondern ihren Stand und die Veränderung in diesem Monat.
- Ein **offen**-Abzeichen markiert wiederkehrende Buchungen, die diesen Monat noch fällig sind. Sie zählen schon als ausgegeben, damit du eine Überschreitung vorher siehst. Einträge im Posteingang unter *Offen* (z. B. von FinReader) zählen nicht.
- Ein **archivierter** Umschlag erscheint blass mit *archiviert* nur in Monaten, in denen er Buchungen hat. Er zeigt nur, was gebucht wurde, und zählt in keine Summe.

**Tippe auf eine Zeile**, um sie aufzuklappen — mehrere gleichzeitig sind möglich. Du siehst die Kennzahlen des Umschlags, ein Diagramm der letzten fünf Monate (jeder mit seinem damaligen Budget als gestrichelte Linie, Rückerstattungen verrechnet) und alle Einträge des Monats. Dazu die Schaltflächen **Budget ändern**, **Umschichten** (nur bei Umschlägen mit Übertrag und Spar-Umschlägen), **Verlauf** und **Alle Buchungen**.

**Budget ändern** — oder *Budget ‹Monat› bearbeiten* unter dem Monatsbalken — öffnet ein Seitenfenster (auf dem Handy von unten) mit **allen Budgets des Monats**, der Cursor im Umschlag, von dem du kamst. Das geht in jedem Monat, auch in einem vergangenen.
- Oben wählst du einmal für alle Änderungen: **Ab diesem Monat** oder **Nur ‹Monat›**. Würde „Ab diesem Monat“ spätere, bereits anders geplante Monate überschreiben, steht das beim Feld (*überschreibt Dez 26 (320.00)*).
- Die Bilanz darüber rechnet laufend mit: Einnahmen (Ziel) − Ausgaben − Sparen = *Nicht verplant* bzw. *Überplant*.
- Unter jedem Feld: bisher ausgegeben bzw. erhalten, der Übertrag, der Durchschnitt der letzten fünf Monate und der alte Wert. Liegt das neue Budget unter dem bereits Ausgegebenen, wird das rot angezeigt.
- **Enter** springt ins nächste Feld, **⌘/Strg + Enter** speichert. Alle Änderungen werden zusammen gespeichert. Schliesst du mit ungespeicherten Änderungen, fragt die App zuerst.
- Für mehrere Monate am Stück führt der Link **Zur Jahresansicht** in die Tabellenansicht (siehe unten).

Auf einem breiten Bildschirm kannst du oben rechts auf die **Tabellenansicht** umschalten: Umschläge untereinander, zwölf Monate nebeneinander. Damit siehst du die Entwicklung eines Umschlags über das Jahr und planst mehrere Monate am Stück.

- **Enter** speichert den einzelnen Monat, **⌘/Strg + Enter** überträgt den Wert bis zum rechten Rand.
- Der **Pfeil** in einer Spaltenüberschrift überträgt den ganzen Monat in alle folgenden Monate. So legst du im Dezember den Januar und alles danach an.
- Wenn du mit der Maus über einen dieser Pfeile fährst, zeigen die betroffenen Zellen vorher an, was sich ändern würde: der alte Wert durchgestrichen, der neue daneben.
- Der **Pfeil nach links** in der Spalte links neben dem ältesten Monat legt genau diesen einen Monat an, mit den Werten des ältesten. So verlängerst du die Historie Schritt für Schritt nach hinten. Auch das hat Folgen: der neue Monat ist bereits vorbei, sein Übertrag wird berechnet, und alle Rückstellungssaldi seither verschieben sich.
- Der **Radiergummi** entfernt Budgets wieder. Bei einem vergangenen Monat entfernt er diesen und alle früheren — dafür gedacht, versehentlich zu früh angelegte Budgets loszuwerden. Bei einem künftigen Monat entfernt er nur diesen. Einen einzelnen Monat mitten in der Vergangenheit kann man nicht entfernen: er wird beim nächsten Laden wieder aufgefüllt, weil ein Monat ohne Betrag weder als Zuteilung zählt noch gekehrt wird.
- Ein Klick auf den **Monatsnamen** wählt diesen Monat aus — die Kennzahlen oberhalb der Tabelle beziehen sich darauf, und die Pfeiltasten `<` und `>` verschieben die Auswahl, ohne die Tabelle zu verlassen.

Jede dieser Aktionen lässt sich rückgängig machen — über die Schaltfläche **Rückgängig** über der Tabelle, solange die Seite offen ist.

Gepunktet unterstrichene Werte sind **noch nicht festgelegt**: für diesen Monat ist nichts gespeichert, und die Zahl zeigt, was er vom Vormonat erben würde. Bearbeiten kannst du sie ganz normal. Ein künftiger Monat zählt erst dann in die Prognose, wenn du ihn festgelegt hast.

**Nicht zugeordnet** ist Geld auf deinen Konten, das noch keinem Budget gehört. Aufgeklappt zeigt es, woraus es besteht: Anfangsbestände der Konten, Buchungen ohne Kategorie, Umbuchungen mit Differenz, Einnahmen, die der Plan nicht verteilt, Restbeträge ohne Ziel und was du schon Budgets zugeordnet hast. **Einem Budget zuordnen** öffnet *Umschichten* mit dem Betrag. Weichen Konten und Budgets je voneinander ab, sagt eine Warnung um wie viel; das ist ein Fehler der App und sollte gemeldet werden.

Die dritte Ansicht, **Zuteilungen**, listet jede Bewegung zwischen Budgets im Monat: den Monatsplan, die Restbeträge, die in jedes Sparziel fliessen, und jede Umschichtung. Chips filtern nach Art, die Budget-Auswahl zeigt nur ein Budget. Der **Verlauf** eines Umschlags zeigt dieselben Bewegungen über alle Monate, mit einem laufenden Saldo, der aufgeht.

*Stand per* bestimmt, auf welchen Tag sich die Salden beziehen. Das Feld folgt dem gewählten Monat: ein vergangener Monat zeigt den Stand an seinem letzten Tag, der laufende Monat zeigt heute, ein künftiger Monat zeigt eine **Prognose** auf sein Ende. Du kannst jederzeit ein eigenes Datum setzen.

## Auswertungen (/insights) [#insights-insights]

<video controls playsinline preload="none" width="1920" height="1080" style="width:100%;height:auto;border-radius:12px" poster="/videos/clip-6-wohin-geht-das-geld.jpg" src="/videos/clip-6-wohin-geht-das-geld.mp4" aria-label="Video: Wohin geht das Geld?"><track kind="subtitles" srclang="de" label="Deutsch" src="/videos/clip-6-wohin-geht-das-geld.vtt"></video>

Vier Tabs:
- **Übersicht** — Summen und Netto für den Zeitraum.
- **Aufschlüsselung** — Ausgaben nach Kategorie / Gruppe.
- **Trends** — Monatsvergleich.
- **Prognose** — Hochrechnung anhand wiederkehrender Regeln und Durchschnitte.
Oben wechselst du Monat / Quartal / Jahr / frei.

## Offen (/pending) [#pending-pending]

Vier Tabs:
- **Offen** — importierte Einträge, die du bestätigen oder ablehnen sollst.
- **Offene IOUs** — gebuchte erstattungsfähige Transaktionen, die noch offen sind, nach Person gruppiert, grösster offener Betrag zuerst. Schuldet dir jemand mehrere Posten, erfasst **Alles zurückgezahlt** eine einzige Rückzahlung für alle.
- **Abgelehnt** — abgelehnte Einträge (zur Nachvollziehbarkeit, wiederherstellbar).
- **Bestätigt** — bereits bestätigte Einträge; die echte Buchung findest du in Buchungen.

In der Tabelle unter *Offen* kreuzt du Zeilen an und bestätigst oder lehnst sie gesammelt ab; das **Häkchen** in einer Zeile (auf dem Handy *Bestätigen*) bestätigt nur diese eine, **Bearbeiten** öffnet sie im Buchungsformular, etwa zum Aufteilen. Das Symbol vor dem Betrag zeigt den Typ (Ausgabe, Einnahme, Umbuchung) und ändert ihn; bei einer Umbuchung wählst du statt der Kategorie das Zielkonto, und bei verschiedenen Währungen den erhaltenen Betrag. Ein gesetzter Ort lässt sich über das kleine **×** am Orts-Symbol wieder entfernen.

Was du in einer Zeile änderst, wird laufend gespeichert — du kannst eine Zeile im Buchungsformular öffnen, die Ansicht wechseln oder die Seite schliessen, ohne dass die Änderungen verloren gehen. Eine geänderte Zeile trägt ein kleines Stift-Symbol: Es zeigt, wie die Zeile ursprünglich angekommen ist, und **Original wiederherstellen** setzt die ganze Zeile darauf zurück.

Beschreibung und Bemerkung schlagen beim Tippen vor, was du schon verwendet hast, wie im Formular *Hinzufügen*: frühere Beschreibungen, und nach `#` deine Tags.

Kommt ein Eintrag ohne Kategorie an, schlägt die App vor, wie er gebucht werden könnte: zuerst aus deinen Buchungen des letzten Jahres (vor allem daraus, wie du denselben Benachrichtigungstext früher gebucht hast), sonst über die KI-Aufgabe *Vorschläge für offene Buchungen*. Die Vorschläge stehen als gestrichelte Chips unter den Feldern, für Beschreibung, Kategorie, Bemerkung, Tags und Ort je ein eigener. Das Symbol sagt woher: die Uhr für *Schon einmal so gebucht*, ✨ für einen KI-Vorschlag. Zeigst du auf einen Chip, siehst du den ganzen Text und bei einem KI-Vorschlag die Sicherheit in Prozent; auf dem Handy steht der ganze Text immer da. Ein Tipp auf den Chip übernimmt nur diesen Wert, **Vorschläge übernehmen** alle auf einmal; von selbst ändert die App nichts. **Vorschläge holen** prüft alle Einträge noch einmal.

Geht Geld ein, das nach einer Rückzahlung aussieht, steht beim Eintrag **Zahlt zurück: …?** mit dem Grund dazu. **Verknüpfen** merkt die Ausgabe beim Eintrag vor (_Zahlt beim Buchen zurück: …_), **Andere Ausgabe wählen** zeigt deine offenen Ausgaben zur Auswahl, und **×** verwirft den Vorschlag. Passen mehrere Zahlungen zur selben Ausgabe, bietet eine Leiste über der Tabelle **Alle verknüpfen** an. Verknüpft wird erst, wenn du den Eintrag bestätigst. In Frage kommen nur Ausgaben, die als _rückzahlbar_ markiert und noch offen sind. Mehr dazu unter [Auszüge](/statements#repayments).

## Abgleich (/reconcile) [#reconcile-reconcile]

Hier prüfst du, ob die App für ein Konto denselben Saldo kennt wie deine Bank. Oben wählst du das Konto, darunter gibt es zwei Tabs. Nicht zu verwechseln mit dem **Auszug-Import**, wo du einen ganzen Auszug Zeile für Zeile einliest.

**Auszüge** listet die Bank-Salden, die du mit **Auszug erfassen** eingetragen hast (Konto, Datum, Saldo laut Auszug, optional Notiz und Anhänge) oder die über die API kamen. Jede Zeile zeigt den Saldo laut Auszug, den **berechneten** Saldo der App am selben Tag und die **Differenz**.
- Ist die Differenz null, schliesst **Als abgeglichen markieren** den Auszug ab.
- Bleibt eine Differenz, die du nicht findest, legt **Ausgleichsbuchung** eine Einnahme oder Ausgabe über genau diesen Betrag am Datum des Auszugs an, in der Kategorie *Reconciliation adjustment* oder in einer Kategorie oder einem offenen Scope deiner Wahl. So landet zum Beispiel das Bargeld, das nach den Ferien fehlt, im Scope der Reise. Buchst du später nochmals aus, ersetzt die neue Ausgleichsbuchung die alte. Löschst du den Auszug später, fragt die App, ob die Ausgleichsbuchung bleiben soll.
- Der berechnete Saldo zählt hier auch fällige, noch nicht gebuchte wiederkehrende Buchungen mit. Der *Verlauf* zählt nur gebuchte, deshalb können die beiden am selben Tag auseinanderliegen.

**Verlauf** zeigt die **Tagessalden** eines Kontos: eine Zeile pro Tag mit Buchungen, nicht verbuchten Posten oder einem erfassten Auszug, neueste zuerst, 60 Tage auf einmal. **Ältere laden** holt die nächsten 60, ganz unten steht der Anfangssaldo.
- Die Spalten sind **Veränderung** (die Buchungen des Tages zusammen), **Saldo Ende Tag** und **Bank (Auszug)** mit der Abweichung oder *Stimmt*.
- Ein Tag, an dem die Bank abweicht, ist rot hinterlegt. Der **rote Balken** am linken Rand markiert den Tag, an dem sie abzuweichen beginnt, nach einem Auszug, der noch stimmte. Dort suchst du den Fehler.
- Ein Tipp auf einen Tag zeigt seine Buchungen. Jede öffnet das Buchungsformular, und nach dem Speichern bist du wieder hier.
- Es zählen nur **gebuchte** Buchungen, wie bei den Kontosalden. Offene Bestätigungen (unter *Offen*) und fällige Daueraufträge stehen mit ⚠ an ihrem Tag. Zeigst du auf das ⚠ (auf dem Handy: antippen), siehst du alle bis zu diesem Tag nicht verbuchten Posten, den Saldo verbucht und den **Saldo inkl. nicht verbucht**.

Wie du damit einen Fehler findest, steht unter [Kontostand mit der Bank abgleichen](/workflows#checking-a-balance-against-the-bank).

## Scopes (/scopes) [#scopes-scopes]

Anlegen, bearbeiten und wechseln von Scopes (Reisen, Projekte, gemeinsame Haushalte). Der aktive Scope erscheint als Chip im Header und beeinflusst Übersicht, Add-Formular und Kategorie-Vorgaben.

## Fremdwährungen (/currencies) [#foreign-currencies-currencies]

Erreichbar über **Einstellungen → Konten**, sobald ein Konto eine andere Währung als deine Hauptwährung hat. Oben steht pro Konto, was darauf liegt, was es dich in der Hauptwährung gekostet hat, was es heute wert ist und der Durchschnittskurs. Den Wert eines Anfangssaldos kannst du hier jederzeit ändern. Was der gespeicherte Wert bedeutet, steht unter [Fremdwährungen](/concepts#foreign-currencies).

**Bisherige Buchungen umrechnen:** Buchungen aus der Zeit, bevor die App Werte speicherte, zählen 1:1, bis du sie hier prüfst; Übersicht, Budgets und Scopes weisen dich darauf hin. Dasselbe gilt für ein neues Konto mit Anfangssaldo. Die Seite schlägt für jede Buchung einen Wert vor und zeigt unter **Das ändert sich** die alten und neuen Stände deiner Budgets und Scopes. Du kannst Werte überschreiben. Erst **Übernehmen** ändert etwas. Abgeschlossene Scopes bleiben abgeschlossen; die Differenz geht an ihre Finanzierungs-Kategorie.

**Neu berechnen:** Hast du später einen Bezug nachgetragen oder geändert, schlägt die Seite neue Werte für die betroffenen Buchungen vor. Von selbst ändert sich nichts.

**Geschätzte Werte:** Findet die App für eine Buchung keinen Kurs, schätzt sie den Wert nach deinem nächstgelegenen Wechsel, sonst 1:1, und holt den Kurs beim nächsten Öffnen nach. Gelingt das nicht, weisen Übersicht, Budgets und Scopes darauf hin, und die Buchung steht hier als *Geschätzt*, bis du ihren Wert einträgst oder bestätigst.

## Einstellungen (/settings) [#settings-settings]

Sämtliche Konfiguration:
- **Einstellungen** — Sprache, Datumsformat, Erscheinungsbild und Währung. Die Währung ist ab der ersten Buchung fest, weil Budgets beim Wechsel nicht umgerechnet würden; Konten können trotzdem andere Währungen haben.
- **Konten** — deine realen Konten. Archivieren geht nur mit einem leeren Konto; hat es noch Geld, fragt die App, wohin der Rest geht: auf ein anderes Konto in derselben Währung, oder als Ausgabe bzw. Einnahme in eine Kategorie (etwa eine abgelaufene Geschenkkarte oder eine erlassene Schuld).
- **Kategorien & Budgets** — Wofür und wie viel. Mit eigenem Monatswechsler: die Beträge gehören zum gewählten Monat. Der Stift neben dem Namen benennt einen Umschlag um; seine Buchungen und Beträge bleiben dabei. Gruppen haben denselben Stift. Hat ein Umschlag im laufenden Monat Buchungen oder ein Budget, fragt die App vor dem **Archivieren** nach: Er verschwindet aus der Budget-Übersicht und dem Monatseditor, seine Buchungen bleiben, und das Budget dieses Monats wird am Monatsende wie bisher abgerechnet.
- **Sparen & Sweeps** — wohin Restbudget am Monatsende fließt.
- **Wiederkehrende Regeln** — automatisches Posten.
- **API-Tokens** — für die öffentliche REST-API.
- **Nextcloud** — Cloud-Speicher für Anhänge.
- **KI-Assistent** — Verbindungen zu deinem eigenen Modell und welche Aufgabe an welcher hängt.
- **KI-Nutzung** — führt zur Seite mit dem Token-Verbrauch nach Verbindung, Modell oder Funktion ([mehr](/ai#usage)).
- **KI-Protokoll** — jede Anfrage an deinen Provider, mit Auszügen aus dem Gesendeten.
- **Webhooks** — eine externe Adresse bei jeder neuen Buchung benachrichtigen.
- **Integrationen** — Anmeldung über einen OIDC-Provider.
- **Verknüpfte Konten** — Anmeldeverfahren deines Accounts.
- **Ort erfassen** — der Schalter für Standortdaten; standardmäßig aus.
- **Audit-Log** — letzte Änderungen.
- **Export / Import** — Daten ein-/ausspielen (auch fürs Selbsthosten).
- **Über** — welche Version und welcher Commit gerade läuft.

