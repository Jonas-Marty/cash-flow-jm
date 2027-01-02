---
title: "Statement import"
description: "Upload a statement as PDF, image or CSV, match its rows against your ledger, and see what is missing, duplicated or booked wrong."
sidebar:
  icon: file-text
---

The AI reads the rows; the app then compares them against your transactions and shows what is missing, duplicated or booked wrong.
## Which file types can I upload? [#which-file-types-can-i-upload]

- **PDF** — the digital statement from your bank. The text layer is extracted locally and only the text is sent to your AI endpoint.
- **Images** — PNG, JPEG, WebP or GIF, e.g. a **photo or screenshot** of a paper statement or a banking app. The image is sent to your AI endpoint as an image, so the connection you use for *Statement extraction* must support vision.

A scanned PDF without a text layer cannot be read — take a photo/screenshot of it instead and upload that as an image.

## How do I import one? [#how-do-i-import-one]

1. Open **Statements**, pick the **account** the statement belongs to.
2. Choose the file (PDF, CSV or image) — from your device or, if Nextcloud is connected, through **Or choose from Nextcloud**. A Nextcloud file is fetched by the server directly; the app keeps no copy, only a link to it.
3. Optionally give it a **name**. Without one, the app shows the file name. You can change it later with the pencil next to the opened import; saving it empty brings the file name back. If you rename the file in Nextcloud, the file name follows when you open the statements page; a name you gave stays.
4. Set the **date tolerance** (default 3 days) — booking dates in the app and at the bank rarely match exactly.
5. Enable **invert amounts** if the statement shows expenses as positive numbers (common on credit-card statements).
6. Start the import. The AI extracts the rows, then a deterministic matcher compares them with your transactions.

## How does a statement get here by itself? [#sent-by-another-app]

A program with your [API token](/api) can send a statement that is already in your Nextcloud. The import appears at once as **Reading**, and the rows follow in the background; this can take a few minutes. If reading fails, the import shows why, and **Try again** starts it once more. The same file is imported only once.

The app recognises which account a statement belongs to by the **Numbers on statements**. You find them under **Settings → Accounts** when you edit an account: IBAN, account number or card number, as printed. A partly hidden card number is enough, and of a complete one the app stores only the first six and last four digits. Two accounts may have the same number if their currencies differ. When you choose an account in the other program, the app remembers the statement's numbers there.

## How does matching work? [#how-does-matching-work]

Matching is done in code, not by the AI:
- **Amount must agree to the cent.** Split transactions are summed per split group first.
- **Date** must be inside your tolerance window.
- **Description similarity** only ranks candidates and decides *exact* vs *probable* — it never creates a match on its own.
- Each app transaction can be consumed by **at most one** statement line, so repeated identical amounts are never double-matched.

## Which statements still need work? [#which-statements-are-done]

Under **Imports**, a ring next to each statement shows how far you are. It is all green once every row is matched or ignored. The red part is the share of rows still open: missing ones, and probable matches you have not confirmed.

## What do the result groups mean? [#what-do-the-result-groups-mean]

- **Missing** — on the statement, but not in the app. Create the transaction with one click (the Add form is prefilled). In the table, description and tags suggest what you have used before as you type.
- **Probable** — a likely match; confirm or reset it.
- **Matched** — exact matches, nothing to do.
- **Ignored** — rows you marked irrelevant (fees you don't track, carry-forwards).
- **Not on the statement** — transactions in the app inside the statement period that the statement does not contain: typically a duplicate, a wrong date, or a booking on the wrong account.

Clicking an underlined title opens the transaction behind it to view or edit; saving and cancelling both return to the same statement. Missing and ignored rows have no transaction.

## Who paid me back? [#repayments]

You paid for the group and the others send you their share. If the expense is marked as _reimbursable_ and still open, the app suggests which incoming payments belong to it, and says why: the name of who owes you, the same amount as others who already paid, or what the AI read in the text.

- **Link** ticks the row and shows **Will repay: …**. Nothing is booked yet; the link is made together with the booking, by **Book selected** or **Create**. The row takes the expense's category unless you picked another.
- **Link all** appears when two or more payments fit the same expense, and shows what stays open afterwards.
- **Choose another expense** and **Link to an expense** list all your open expenses in the account's currency.
- **Link now** is for payments that are booked already; the link is made at once.
- **×** drops a suggestion. **Re-analyze** looks again.

At most the amount still open is linked. Nothing is linked without your tap.

## What is sent to my AI provider? [#what-is-sent-to-my-ai-provider]

It depends on the file type. **CSV and TSV are read entirely locally — nothing reaches a provider at all.** For a PDF, the embedded text layer is extracted and sent in chunks; for an image, the picture itself.

A second pass then runs automatically to categorise lines that matching could not tie to a transaction. That pass also sends a **snapshot of your ledger** — accounts, categories and your recent transactions — because without that context it cannot guess where a line belongs. Matching itself runs on the server with no AI call.

If you have open reimbursable expenses, the incoming payments that your own bookings could not explain are sent along with those expenses, **including the names of who owes you**, to find repayments. Account numbers in the texts are masked first. This also applies to CSV files.

Choose connections under **Settings → AI Assistant**, separately for *Statement extraction* and *Line classification*; the usual fallback to the next enabled connection applies.
