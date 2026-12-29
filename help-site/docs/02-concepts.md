---
title: "Grundkonzepte"
description: "Konten, Umschläge, Scopes, IOUs und Sweeps — die Bausteine des Budgets, jeder mit einem durchgerechneten Beispiel in Franken."
sidebar:
  icon: book-open
---

Stell dir einen Satz Umschläge, ein Notizbuch und einen Aktenschrank vor — nur digital.

## Konto [#account]

Ein realer Geldbehälter: Bankkonto, Bargeld, Kreditkarte, Sparbuch. Jede Buchung gehört zu genau einem Konto (Übertrag zu zweien).

**Beispiel:** Du hast vielleicht *UBS Giro*, *PostFinance Spar*, *Bargeld* und *Visa Kreditkarte*. Wenn du mit der Visa einkaufen gehst, wird die Buchung auf das Konto *Visa Kreditkarte* gebucht. Wenn du am Bankomat Bargeld abhebst, ist das ein Übertrag von *UBS Giro* nach *Bargeld*.

**Vorzeichen des Anfangssaldos:** Für jedes Konto gilt dieselbe Regel, egal ob Guthaben oder Schuld:
- **Positiv** = Geld, das dir gehört (Bankguthaben, Restwert einer Prepaid-Karte).
- **Negativ** = Geld, das du schuldest (Kreditkartenschuld, offenes Darlehen).

**Beispiel — neue Kreditkarte:** Du legst die Visa in der App an, hast damit aber schon 500 CHF ausgegeben, bevor du mit dem Erfassen begonnen hast. Trag als Anfangssaldo **-500** ein. Der Saldo zeigt dann *-500.00 CHF* («ich schulde 500»). Neue Ausgaben machen ihn negativer, eine Zahlung von deinem Bankkonto weniger negativ. Hättest du *+500* eingetragen, würde die App die Karte wie ein aufgeladenes Guthaben behandeln, und dein Vermögen wäre um 1,000 CHF daneben. Dasselbe gilt für Hypotheken, Privatkredite und jede andere Schuld — fang negativ an, wenn du aktuell etwas schuldest.

## Buchung [#transaction]

Eine einzelne Geldbewegung: Ausgabe, Einnahme oder Übertrag. Mit Datum, Betrag, Konto, Kategorie und optional Tags, Anhängen, Notizen.

**Beispiel:** Am 5. Juni gibst du 64.50 CHF bei der Migros mit der Debitkarte aus. Das ist eine **Ausgabe** von 64.50, auf dem Konto *UBS Giro*, in der Kategorie *Lebensmittel*. Am 30. Juni zahlt dir dein Arbeitgeber 5,200 CHF Lohn — das ist eine **Einnahme** auf *UBS Giro*, Kategorie *Lohn*. 200 CHF von Giro auf Sparbuch zu überweisen ist ein **Übertrag**.

## Kategorie [#category]

Wofür das Geld war (Lebensmittel, Gehalt, Miete…). Kategorien sind gruppiert; die meisten sind monatliche *Umschläge*, für die du Budgets setzen kannst.

**Beispiel:** Du legst Kategorien an wie *Lebensmittel*, *Restaurant*, *Kaffee*, *Miete*, *Strom*, *Lohn* und *Urlaubsrücklage*. Wenn du einen Kauf erfassen willst, wählst du die Kategorie, damit die App weiss, aus welchem Umschlag das Geld kommen soll. Eine Rückerstattung von einer Freundin buchst du ebenfalls in eine Kategorie — oder lässt die Kategorie weg, damit sie dein Budget nicht beeinflusst.

## Kategoriegruppe [#category-group]

Bündelt verwandte Kategorien (z. B. *Essen* enthält Lebensmittel, Restaurant, Kaffee). Wird in Auswertungen und für gemeinsame Sweep-Einstellungen verwendet.

**Beispiel:** Deine Gruppe *Essen* enthält *Lebensmittel*, *Restaurant* und *Kaffee*. Deine Gruppe *Fixkosten* enthält *Miete*, *Versicherung* und *Telefon*. In der Aufschlüsselung unter *Auswertungen* siehst du dann die Summen pro Gruppe — und erkennst auf einen Blick, ob du mehr für Essen oder für Fixkosten ausgibst.

## Umschlag / Budget [#envelope-budget]

<video controls playsinline preload="none" width="1920" height="1080" style="width:100%;height:auto;border-radius:12px" poster="/videos/clip-3-budgets-lesen.jpg" src="/videos/clip-3-budgets-lesen.mp4" aria-label="Video: Budgets lesen und umschichten"><track kind="subtitles" srclang="de" label="Deutsch" src="/videos/clip-3-budgets-lesen.vtt"></video>

Der monatliche Betrag, den du in einer Kategorie ausgeben willst. Die Budget-Seite zeigt den verbleibenden Stand pro Umschlag.

Jeder Monat hat seinen eigenen Betrag. Ein neuer Monat übernimmt den Betrag des Vormonats, und du kannst **jeden Monat ändern — auch vergangene**. Beim Ändern wählst du, ob nur dieser Monat gilt oder dieser Monat und alle folgenden.

Wenn du die App eine Weile nicht geöffnet hast, werden **alle übersprungenen Monate nachgetragen**: Warst du von Ende Juli bis Anfang Dezember weg, bekommen August bis Dezember den Juli-Betrag. Das ist nicht nur Kosmetik — ein Monat ohne Betrag zählt weder als Zuteilung noch beim Kehren, und deine Rückstellungen wären entsprechend zu tief.

**Beispiel:** Du budgetierst 400 CHF für *Lebensmittel* im Juni. Der Umschlag startet mit 400. Nach dem Einkauf bei Migros für 120 bleiben 280. Wenn du später 50 beim Bäcker ausgibst, sinkt er auf 230. Wenn du eine Rückerstattung von 30 CHF für ein gemeinsames Abendessen bekommst (verknüpft mit einer IOU), wächst der Umschlag wieder auf 260 — weil du einen Teil des Essensgeldes zurückbekommen hast.

Am Monatsende entscheidet ein Schalter pro Kategorie, **Überträge**, was mit dem Rest passiert: Ist er aus, wird der Rest (oder das Defizit) in die Sparkategorie gekehrt und der Umschlag startet frisch. Ist er an, bleibt der Stand stehen und läuft weiter. Beide Arten bekommen jeden Monat ihre Zuteilung.

## Scope [#scope]

Ein Filter, der die App vorbelegt — z. B. eine Reise, ein Projekt, ein gemeinsamer Haushalt. Der aktive Scope beeinflusst Übersicht, Buchungsliste und Add-Formular.

<video controls playsinline preload="none" width="1920" height="1080" style="width:100%;height:auto;border-radius:12px" poster="/videos/clip-7-ferien-planen.jpg" src="/videos/clip-7-ferien-planen.mp4" aria-label="Video: Ferien planen mit einem Scope"><track kind="subtitles" srclang="de" label="Deutsch" src="/videos/clip-7-ferien-planen.vtt"></video>

**Wofür er gedacht ist:** Ein Scope ist für **einmalige Ereignisse** (Urlaub, Musikfestival, Hochzeit), bei denen du alle dazugehörigen Ausgaben an einem Ort sammeln und dann mit einer einzigen sichtbaren Geld-Umverteilung **abschliessen** willst. Wenn du einen Scope schliesst, wird der Gesamtbetrag virtuell aus einer Finanzierungskategorie in die eigene Kategorie des Scopes verschoben — so siehst du die Gesamtkosten in einer transparenten "Zahlung".

**Wofür er NICHT gedacht ist:** Für reguläre monatliche Ausgaben. Erstelle keinen Scope für *Lebensmittel* oder *Restaurant* — die gehören in normale Budgetkategorien mit monatlichen Umschlägen.

**Beispiel:** Du erstellst einen Scope *Glastonbury 2025* mit einem geplanten Budget von 1,200 CHF, finanziert aus deiner Kategorie *Freizeit*. Während dem Festival erfasst du Tickets, Camping-Ausrüstung, Essen und Getränke — alles mit dem Scope markiert. Wenn du zurück bist, schliesst du den Scope: die App verschiebt 1,180 CHF (was du tatsächlich ausgegeben hast) von *Freizeit* nach *Glastonbury 2025*. Jetzt siehst du die gesamten Festival-Kosten als eine Zeile, und dein *Freizeit*-Umschlag wurde entsprechend reduziert. Dann schaltest du zurück auf den Standard-Scope — und dein normales Haushaltsbudget ist wieder da.

Ein abgeschlossener Scope steht danach auf genau 0. Erfasst oder löschst du später noch eine Buchung darin, oder änderst du Betrag, Typ oder Kategorie einer seiner Buchungen, öffnet die App den Scope wieder; Formular und Liste sagen dir das vorher. Beim nächsten Abschliessen wird nur noch der neue Gesamtbetrag verrechnet, nichts doppelt. Beschreibung, Datum und Notiz kannst du ohne diese Folge ändern.

## Fremdwährungen [#foreign-currencies]

Budgets und Scopes rechnen in deiner Hauptwährung. Zahlst du von einem Konto in einer anderen Währung, etwa bar in Euro, speichert die App zur Buchung deshalb zusätzlich ihren **Wert in der Hauptwährung**. Mit diesem Wert zählt sie in Budgets, Scopes und Auswertungen; auf dem Konto bleibt der bezahlte Betrag. Der Wert ändert sich danach nicht mehr mit dem Kurs, damit eine abgeschlossene Reise auch in einem Jahr noch aufgeht.

So entsteht der Wert:

- **Geld gewechselt oder abgehoben** (Übertrag aus der Hauptwährung): was du dafür bezahlt hast.
- **Ausgegeben:** zum Durchschnittskurs des Geldes auf dem Konto. Die Buchung, die das Konto leert, nimmt den ganzen restlichen Wert mit.
- **Eingenommen:** zum Kurs des Tages. Zahlt die Einnahme eine Ausgabe zurück, etwa eine Kaution, gilt der Kurs dieser Ausgabe, und beides hebt sich genau auf.
- **Anfangssaldo:** zum Kurs des Tages, an dem das Konto beginnt. Den Wert kannst du unter [Fremdwährungen](/screens#foreign-currencies-currencies) anpassen.

Das Formular zeigt den Wert unter dem Konto. Bei einer aufgeteilten Buchung gilt er für alle Positionen zusammen. Weisst du es genauer, überschreibst du ihn, und die App verteilt ihn bei einer Aufteilung nach Betrag; **Automatisch** stellt ihn zurück.

**Beispiel:** Du hebst 400 EUR ab und zahlst dafür 376 CHF, also 0.94 CHF pro Euro. Ein Abendessen für 96 EUR zählt im Scope der Reise als 90.24 CHF. Wechselst du übrige Euro zurück und bekommst mehr oder weniger, als sie gekostet haben, landet die Differenz in *Nicht zugeordnet*, nicht bei der Reise.

**Was passiert, wenn sich der Kurs ändert?** Budgets zählen, was dich deine Euro gekostet haben. Das Nettovermögen auf der Übersicht zeigt, was sie heute wert sind. Angenommen, du hast noch 60 EUR, gekauft zu 0.94, also für 56.40 CHF, und der Euro fällt auf 0.90:

- **Budgets, Scopes und bisherige Buchungen** ändern sich nicht. Die 60 EUR zählen weiter als 56.40 CHF.
- **Das Nettovermögen** zählt sie noch mit 54.00 CHF. Der Unterschied steht unter [Fremdwährungen](/screens#foreign-currencies-currencies).
- **Gibst du sie aus,** zählt das als 56.40 CHF.
- **Wechselst du sie zurück** und bekommst 54.00 CHF, sinkt *Nicht zugeordnet* um 2.40 CHF. Deine Budgets bleiben gleich.
- **Hebst du weitere Euro ab,** ändert sich nur der Durchschnittskurs für spätere Ausgaben.

## IOU / erstattungsfähig [#iou-reimbursable]

<video controls playsinline preload="none" width="1920" height="1080" style="width:100%;height:auto;border-radius:12px" poster="/videos/clip-4-essen-teilen.jpg" src="/videos/clip-4-essen-teilen.mp4" aria-label="Video: Essen teilen"><track kind="subtitles" srclang="de" label="Deutsch" src="/videos/clip-4-essen-teilen.vtt"></video>

Eine Buchung, die markiert wurde, weil dir jemand Geld schuldet (oder umgekehrt). Offene IOUs bleiben sichtbar, bis du sie schliesst — durch Rückzahlungen, bis der Betrag gedeckt ist, durch Abschreiben, oder durch Stornieren.

**Beispiel:** Du zahlst 120 CHF für ein Team-Abendessen mit deiner Kreditkarte; dein Kollege schuldet dir die Hälfte. Du buchst die Ausgabe als 120 CHF, aktivierst **Erstattungsfähig** und gibst *Kollegin Anna* als Gegenpartei an. Die vollen 120 belasten deinen *Restaurant*-Umschlag, aber eine offene IOU über 60 erscheint auf der Übersicht. Wenn Anna dir via TWINT zurückzahlt, erfasst du die Rückzahlung — die IOU schließt sich und dein *Restaurant*-Umschlag wird um 60 wieder aufgestockt.

Du musst eine Ausgabe nicht vorher markieren: Beim Erfassen einer Einnahme kannst du unter **Zahlt Ausgaben zurück** jede Ausgabe wählen, die sie begleicht; sie wird dann zur IOU. Siehe [Gemeinsame Ausgabe und Rückzahlung](/workflows#shared-expense-and-getting-repaid).

## Offene Buchung [#pending-transaction]

Ein Eintrag, der aus einem externen System (oder über die öffentliche API) importiert wurde und noch nicht gebucht ist. Du prüfst und bestätigst oder lehnst ab.

**Beispiel:** FinReader liest auf deinem Handy die Zahlungsmeldung deiner Bank und schickt sie an die App: *Coop, 45.30 CHF, 12. Juni*. Sie landet unter **Offen**, weil die App noch nicht weiss, welcher Kategorie sie gehört. Du öffnest sie, weist *Lebensmittel* zu und klickst **Bestätigen**. Jetzt ist sie eine echte Buchung in deinem Kontenbuch.

## Wiederkehrende Regel [#recurring-rule]

Eine Vorlage, die Buchungen nach Zeitplan erzeugt (Miete, Gehalt, Abos). Einzelne Vorkommen lassen sich überspringen, ändern oder posten.

**Beispiel:** Deine Miete von 1,450 CHF fällt jeden 1. des Monats an. Du legst eine Regel an: Betrag 1,450, Kategorie *Miete*, Konto *UBS Giro*, Tag-im-Monat = 1. Die Übersicht zeigt das nächste anstehende Vorkommen. Falls du im Urlaub bist und der Vermieter die Abbuchung auf den 5. verschiebt, kannst du dieses eine Vorkommen ändern, ohne die Regel anzufassen.

**Wie der Zeitplan gebildet wird (v2-Engine):**
- **Intervall** ist eine ganze Monatszahl (1 = monatlich, 3 = quartalsweise, 12 = jährlich). Kein Wochen-Takt.
- **Ausführung** ist der Tag, an dem das Geld fliesst. Er zählt für Konto und Budget. Die **Berichtsperiode** ist die Zeit, für die du bezahlst. Sie erscheint nur im Text der Buchung, über `${periodFrom}` und `${periodTo}`. Beispiel Netflix: bezahlt am 15. Januar, Berichtsperiode 15. Januar bis 14. Februar.
- Beide werden *unabhängig* konfiguriert, jeweils mit eigener Tagesregel (`FixedDay N`, `LastDay`, `FirstDay`). Beispiel: am letzten Werktag ausführen, aber für den 1.–31. berichten.
- **Wochenend-Anpassung** (`None` / `PreviousBusinessDay` / `NextBusinessDay`) verschiebt nur das *Ausführungsdatum*; die Berichtsperiode bleibt am ursprünglichen Fälligkeitstag verankert.
- **Erste abgerechnete Periode** legt fest, welche Monate die erste Zahlung abrechnet, gezählt in Monaten ab dem Startmonat (bis drei Jahre in beide Richtungen). Jede weitere Zahlung rückt um das Intervall weiter. So kann eine Zahlung eine vergangene oder zukünftige Periode abrechnen: MwSt-Abrechnung im April für Q1, eine Quartalsrechnung für Juli–September, bezahlt am 4. November, oder eine Prämie, im Dezember für das nächste Jahr in Rechnung gestellt.
- Beschreibung und Notiz unterstützen die Tokens `${date}`, `${dueDate}`, `${periodFrom}`, `${periodTo}`, `${runNumber}`, mit Datumsformatierern wie `dd.MM.yyyy`, `MMMM`, `Q` (Quartal), `S` (Halbjahr), `T` (Trimester), `ww` (ISO-Woche). Ältere Tokens (`${periodLabel}`, `${today}`, `${year}`, …) werden nicht mehr unterstützt — der Editor warnt, wenn eine gespeicherte Vorlage sie noch verwendet.
- **Ändert sich der Takt** — etwa wenn ein Abo von monatlich auf jährlich wechselt — setzt du die alte Regel auf ein Enddatum und legst mit **Regel duplizieren** eine Kopie mit den neuen Daten an. Die Kopie übernimmt Betrag, Konto, Kategorie und Aufteilungen, startet aber heute und ohne Enddatum. Die alte Regel behält ihre gebuchten Vorkommen, damit vergangene Monate weiterhin nach dem Zeitplan erklärt werden, der damals galt.
- **Beendet** ist eine Regel mit Enddatum, sobald nichts mehr zu buchen ist: Der letzte Eintrag ist gebucht oder übersprungen, auch wenn das Enddatum noch nicht erreicht ist. Solange ein Eintrag offen ist, bleibt sie unter *Aktiv*, auch nach dem Enddatum. Löschst du die letzte Buchung oder setzt ein späteres Enddatum, wird sie wieder aktiv. Regeln ohne Enddatum enden nie von selbst.

## Abgleich [#reconciliation]

Abgleichen heisst: den Saldo, den deine Bank für ein Konto an einem Tag nennt, mit dem Saldo vergleichen, den die App aus deinen Buchungen ausrechnet. Du trägst den Bank-Saldo auf der Seite **Abgleich** als Auszug ein; die App zeigt die Differenz und im Tab *Verlauf*, an welchem Tag sie entstanden ist.

**Beispiel:** Dein E-Banking sagt am 30. Juni, dein Giro hat 3,240 CHF. Die App rechnet 3,440 CHF. Im *Verlauf* stimmt der Auszug vom 15. Juni noch, ab dem 18. Juni weicht die Bank um 200 ab: An diesem Tag hast du einen Übertrag aufs Sparbuch erfasst, ihn aber versehentlich vom Giro auf das falsche Konto gebucht. Nach der Korrektur stimmen beide Seiten wieder überein.

Ob deine **Umschläge** zusammen mit den Konten aufgehen, ist eine andere Frage. Sie beantwortet die Budgets-Seite unter *Nicht zugeordnet*.

## Sweep / Sparziel [#sweep-savings-target]

Am Monatsende kann übriges Budget aus einem Umschlag in eine Sparkategorie *gekehrt* werden. Ein Standardziel und Gruppen-Overrides sind möglich.

**Was passiert mit übrigem Geld?**
Stell dir vor, dein *Lebensmittel*-Umschlag hatte 400 CHF für Juni. Du hast nur 350 ausgegeben. Am Ende des Monats können die verbleibenden 50 CHF per **Sweep** in deine *Urlaubsrücklage* (oder ein anderes konfiguriertes Sparziel) überführt werden. Die 50 CHF gelten dann als gespart, und der *Lebensmittel*-Umschlag wird für den frischen Juli auf null zurückgesetzt.

**Was passiert bei Überziehung?**
Stell dir vor, du hast 400 CHF für *Lebensmittel* budgetiert, aber 450 ausgegeben. Am Monatsende zeigt der Umschlag −50, und diese 50 werden dem Sparziel **abgezogen** — genau wie übriges Geld ihm gutgeschrieben würde. Ein Sweep läuft in beide Richtungen. Juli startet wieder bei 400.

Umschläge mit **Überträgen** verhalten sich am Monatsende anders, nicht bei der Zuteilung: Auch sie bekommen jeden Monat ihren Betrag, aber der Rest wird nicht gekehrt, sondern bleibt liegen und summiert sich. So funktionieren *Steuern* — du legst monatlich 600 zurück und zahlst einmal im Jahr 7,200, ohne dass die Rechnung dein Monatsbudget sprengt.

Beide Sweeps werden bei jedem Aufruf neu berechnet, nie gespeichert. Es gibt keinen Monatsabschluss, den du anstossen müsstest, und wenn du eine alte Buchung änderst, ändert sich der Sweep jenes Monats mit.

## Anhang [#attachment]

Eine Datei (Quittung, Rechnung), die einer Buchung beiliegt. Sie bleibt in deiner Nextcloud; die App speichert nur einen Link darauf.

**Beispiel:** Nach dem Bezahlen von 89 CHF beim Zahnarzt fotografierst du die Quittung und hängst sie an die Buchung an. Sechs Monate später, wenn deine Krankenkasse einen Nachweis verlangt, öffnest du die Buchung — und die Quittung ist gleich zur Hand.

## Tag [#tag]

Ein freies Label für Buchungen, das du durchsuchen kannst. Praktisch für Querschnitte, die nicht zu einer Kategorie passen (z. B. *urlaub-2025*).

**Beispiel:** Du markierst Flug, Hotel und Restaurantbesuche mit *#paris-2025*. Später suchst du nach diesem Tag und siehst die Gesamtkosten der Reise über alle Kategorien hinweg — ohne für jeden Ausgabentyp eine separate *Paris*-Kategorie anlegen zu müssen.

## Ort [#location]

Wo du gezahlt hast: Koordinaten, Genauigkeit und eine Bezeichnung wie *Coop Bahnhof*. **Standardmässig aus** — du schaltest es unter **Einstellungen → Ort erfassen** ein.

**Beispiel:** Du zahlst im Coop am Bahnhof und die App merkt sich den Ort. Beim nächsten Einkauf dort schlägt sie dir *Lebensmittel* und dieselbe Beschreibung vor, weil sie den Ort wiedererkennt.

Was dabei gespeichert wird und welche Kartendienste davon erfahren, steht unter [Orte erfassen](/location).
