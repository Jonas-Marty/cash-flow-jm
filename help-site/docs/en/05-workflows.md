---
title: "Common workflows"
description: "Worked end-to-end recipes: a shared expense and getting repaid, importing via the API, monthly close, checking an account against e-banking, recurring bills and Nextcloud."
sidebar:
  icon: list-ordered
---

## Shared expense and getting repaid [#shared-expense-and-getting-repaid]

1. Add the expense, toggle **Reimbursable** and pick the counterparty.
2. It appears under **Open IOUs** on the dashboard.
3. When you receive the money, click **Add repayment** — the form is pre-filled, just save.
4. The IOU auto-closes once fully covered. If you get back less than you paid — or more, say 20.00 against an outlay of 19.50 — **write off the rest**: the difference is charged to or credited to your envelope instead of landing nowhere.

**Didn't know beforehand that you'd be repaid?** Just record the income and, under **Repays expenses**, search for the expense or expenses it settles. The search covers every open expense in the income's currency, including parts of a split, and suggests combinations that add up. Picking an expense makes it reimbursable; it takes the counterparty from **From whom** if it has none. Untick it later and it becomes a normal expense again, with its earlier category.

**Got too much back?** Split the income: one item repays the expense, and for the other you turn on **Lent to me / to pay back** and name the person. It shows as money you owe and never counts as *Unallocated*. When you send it back, use **Add repayment** on that entry.

For each expense you decide:

- **Rest** (when the income doesn't cover all of it): *still to come* keeps it open. *My share* keeps it with you — either **write it off** (expense and income both go to the chosen category) or **split the expense** (your share stays in the category; the repaid part and the income have none).
- **Budget** (when it is repaid in full, or the rest is still coming): the default is **Remove the expense's category** — the expense no longer counts in any envelope, and neither does the income. Or **book the income to a category**, such as the expense's.
- **Surplus** (the income brings more): credit it to a budget, or split it off as its own line.

The income's category follows from these choices; if they involve different categories, the income is split automatically. A split income has its own picks per line.

**Changing it later:** Edit the income and **Reimbursables covered** shows the reimbursables it covers, with amounts you can change, and the open ones below. You can't assign more than the income. Edit a reimbursable and **Repayments** shows how much has come back, with **Unlink** on each repayment; the reimbursable is then open again.

## Importing transactions via the API [#importing-transactions-via-the-api]

1. In **Settings → API tokens**, create a token.
2. POST entries to `/api/public/pending-transactions` (see Swagger UI at `/api/public/docs`).
3. Imported entries appear in **Pending → Pending**. Review and confirm or reject.

## Monthly close [#monthly-close]

1. Record each account's bank balance on **Reconcile** and check that it matches (see below). On **Envelopes**, *Unallocated* shows whether any money still belongs to no budget.
2. Leftovers sweep themselves — once a month is over, whatever is left in (or overspent from) each monthly envelope moves to its sweep target automatically. Nothing to click.
3. Review **Insights → Overview** and **Trends** to spot anomalies.
4. Adjust next month's envelopes if needed.

## Checking a balance against the bank [#checking-a-balance-against-the-bank]

1. Read an account's balance on a given day in your e-banking, ideally at the end of a statement.
2. **Reconcile → Add statement**: enter the account, date and balance. The *Statements* tab shows the difference to the computed balance.
3. If it is zero: **Mark as matched**, and you are done.
4. Otherwise switch to the **History** tab. The red bar shows the first day where the bank differs. Feel free to record older balances from your e-banking as well: the more days have a statement, the closer the bar narrows the mistake down.
5. Expand that day and compare its bookings with the bank. Typical causes are a missing booking, a wrong amount, a wrong date or the wrong account. A ⚠ means something is not posted yet: a pending confirmation under *Pending* or a due standing order.
6. Open the booking, fix it, save. You land back on History and see whether the row now says *Matches*.
7. If you can't find the difference, **Post compensation** on the *Statements* tab books it as its own entry, in a category or scope if you like, so the account matches from there on.

## Recurring bills [#recurring-bills]

1. In **Settings → Recurring rules**, add a rule with cadence, amount and category.
2. The dashboard's *Upcoming* card shows pending occurrences.
3. Post, edit or skip each occurrence individually.

## Connecting Nextcloud [#connecting-nextcloud]

In Nextcloud, add a client under *Administration → Security → OAuth 2.0*, with the redirect URI that **Settings → Nextcloud** shows. Enter the server URL, client ID and client secret there, save, and click **Connect**. The client ID and secret stay stored afterwards: leave the fields empty to keep them.

You then choose files in a picker. Without a search term you browse your folders, and the last one you used is remembered. From two characters on, it searches all of your Nextcloud. Files are sorted by name, Z to A by default, so names that start with a date show the newest first. Attachments to transactions show only PDFs and images by default. The eye next to a file opens a preview, over the list on a phone. Nothing is uploaded: the app stores a permanent link that keeps working after the file is renamed or moved. If you rename a file in Nextcloud, the app shows the new name the next time you open the transaction, the reconciliation or the statements page. Deleting the attachment here leaves the file in your Nextcloud.

The connection renews itself. Nextcloud grants access for one hour at a time, and the app fetches a new grant automatically. You only need to reconnect if you remove the app in Nextcloud under *Personal settings → Security → Devices & sessions*, or leave it unused for a year. The app tells you when that happens.

