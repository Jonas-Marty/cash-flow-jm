---
title: "Screens"
description: "What each main screen shows and what you use it for — from the dashboard through Envelopes to Reconcile and Settings."
sidebar:
  icon: layout-dashboard
---

## Dashboard (/) [#dashboard]

Your home screen. Shows account balances grouped into Assets and Liabilities, monthly budget summary, open IOUs (grouped by person), pending confirmations, upcoming recurring posts, top transactions of the month, a daily spend heatmap, and a trend strip. Each card is a quick jump-off to the related screen.

## Transactions (/transactions) [#transactions-transactions]

The full transaction list. Filter by date, account, category, type, scope or tag. The amount filter supports operators like `>100`, `<=50`, `10-30` or `=42`. Tap a row to edit or delete.

Next to the number of results is the **sum** of the filtered transactions, and next to *selected* the sum of the ticked ones: income minus expenses. Transfers between your accounts don't count. Transactions in a foreign currency count at their stored value in the main currency; while they have none, their sum is shown separately in their own currency.

The bar at the bottom also shows the average of the ticked transactions, and income and expenses separately when both are ticked. To tick a whole range, tick the first row and then hold **Shift** while ticking the last.

Transfers between your accounts are marked in the table: *Transfer* stands where the budget would be, the account column shows source → destination, and when a different amount arrived on the destination account (in another currency, say) it is shown next to the amount.

## Add (/add) [#add-add]

The form to record a new transaction. Pick type (expense / income / transfer), amount, date, account and category. Optional fields: counterparty, scope, tags, attachments, notes, and the *reimbursable* flag for IOUs. Smart suggestions pre-fill based on past entries.

The **Impact** card shows what saving will change before you save: the account balance, net worth, the category's budget (remaining or saved up) and, when a debt is involved, what someone owes you or you owe them, including what a repayment settles. The database works the figures out in a trial run, and only what moves is shown. When a booking falls into a closed month, that month gets its own row and, indented below it, the leftover that now flows differently into its savings target.

When **editing**, the card has two blocks: **This edit** is what saving changes compared with now (*No changes yet* before your first change), **This entry** is its whole effect, as if you were recording it new. When the app knows why it can't be saved like this, the reason replaces the figures and saving waits. When the impact can't be calculated for any other reason, that is most likely the app's fault: you can still save.

**Split into multiple items** turns one charge into several lines, for example when you get part of it back. **50/50** fills both lines with half of the amount; with more lines the button shares it equally. A cent that does not divide goes to the first line. When you change the total, the lines follow, until you type an amount into a line yourself. Next to each amount field you see what is still left; tapping **+ Rest** adds it to that line.

For a **transfer** in one currency you can pick **Received more than paid**, for example for a gift card worth 1000 that cost 960. You enter the amount received and choose which rolling budget the gain goes to. Receiving less than you paid is not allowed: that difference is a fee and is recorded as its own booking.

Another app can open this form already filled in, for example the AI Document Router for a document without a matching transaction. When you save, the tab closes and you are back in that app, which picks the new transaction. If you opened the form from an installed app, the tab may stay open; the transaction is saved all the same.

## Envelopes (/envelopes) [#envelopes-envelopes]

Your monthly budget view, compact enough to see at a glance where you stand against the plan. The arrows step through months, and the month name opens a picker. Configure rollover and sweep targets in **Settings → Savings & sweeps**.

**At the top** are four figures:
- **Spent, monthly budgets** — spent (including recurring bookings still due) out of planned, for envelopes without rollover only.
- **Left** — what is still left on those envelopes. Rolling envelopes (↻) are left out on purpose: money saved up over months for one bill would otherwise show as "left" every month.
- **Status** — how many envelopes are **over**, or *all on plan*.
- **Income** — received out of expected.

Below them, one bar shows the whole month. When the plan does not balance — the budgets hand out less or more than the income target — the difference is stated underneath: it ends up in, or is missing from, *Unallocated*.

**Each envelope is one line** in its group (income first, then the order from Settings): the status on the left, the bar in the middle, on the right what is left or how far it is over. A group turns red as soon as one envelope in it is over, and green when all are used up. On a phone, a ring replaces the bar.
- A rolling envelope reads *of plan ± carry-over ↻*: what earlier months left (or overspent) counts too.
- Savings envelopes show no bar, but their balance and this month's change.
- A **pending** badge marks recurring bookings still due this month. They already count as spent, so you see an overrun before it happens. Entries in the *Pending* inbox (from FinReader, say) do not count.
- An **archived** envelope shows faded, marked *archived*, only in months where it has bookings. It shows what was booked and counts in no total.

**Tap a line** to open it — several can be open at once. You see the envelope's figures, a chart of the last five months (each with the budget that applied then as a dashed line, refunds netted) and every entry of the month. Below are **Change budget**, **Reallocate** (only on rolling and savings envelopes), **History** and **All bookings**.

**Change budget** — or *Edit ‹month› budget* under the month's bar — opens a side panel (from the bottom on a phone) with **every budget of the month**, the cursor in the envelope you came from. It works in any month, including one that has already ended.
- At the top you choose once for all changes: **This month and later** or **Only ‹month›**. When "This month and later" would overwrite later months already planned differently, the field says so (*overwrites Dec 26 (320.00)*).
- The balance above it updates as you type: Income (target) − spending − savings = *Not planned* or *Overplanned*.
- Under each field: spent or received so far, the carry-over, the average of the last five months and the old value. A new budget below what is already spent is shown in red.
- **Enter** moves to the next field, **⌘/Ctrl + Enter** saves. All changes are saved together. Closing with unsaved changes asks first.
- For several months in one pass, the **Open year view** link leads to the table view (see below).

On a wide screen you can switch to the **table view** from the top right: envelopes down, twelve months across. It shows what an envelope has done over the year and lets you plan several months in one pass.

- **Enter** saves that one month; **⌘/Ctrl + Enter** carries the value to the right edge.
- The **arrow** in a column heading carries that whole month into every later month. This is how you set up January and everything after it while it is still December.
- Hovering either arrow previews the change: every affected cell shows its old value struck through next to the new one.
- The **left arrow**, in the column just before the oldest month, creates that one month from the oldest month's values — extending your history backwards a step at a time. This has consequences too: the new month has already ended, so its sweep is computed and every savings balance since shifts.
- The **eraser** removes budgets again. On a past month it removes that one and every earlier month — this is how you get rid of budgets created too early by accident. On a future month it removes just that one. A single month in the middle of the past cannot be removed: the next load refills it, because a month with no amount counts as neither an allocation nor towards sweeping.
- Clicking a **month name** selects it — the figures above the table follow your selection, and `<` and `>` move it without leaving the table.

Each of these can be undone — from the **Undo** button above the table, for as long as the page stays open.

Figures with a dotted underline are **not decided yet**: nothing is stored for that month, and the number shows what it would inherit from the month before. They edit like any other cell. A future month only counts towards the projection once you have set it.

**Unallocated** is money in your accounts that no budget holds yet. Expanded, it shows what it is made of: account opening balances, transactions without a category, transfers with a difference, income the plan does not hand out, leftovers with no target, and what you have already assigned to budgets. **Assign to a budget** opens *Reallocate* with the amount filled in. Should accounts and budgets ever differ, a warning says by how much; that is a bug in the app and worth reporting.

The third view, **Allocations**, lists every movement between budgets in the month: the monthly plan, the leftovers flowing into each savings target, and every reallocation. Chips filter by kind, and the budget picker narrows it to one budget. An envelope's **History** shows the same movements across all months, with a running balance that adds up.

*Balances as of* sets the date the balances are read at. It follows the month you are viewing: a past month reads at its last day, the current month reads today, and a future month reads as a **projection** to its end. You can always set a date of your own.

## Insights (/insights) [#insights-insights]

Analytics in four tabs:
- **Overview** — totals and net flow for the chosen period.
- **Breakdown** — spending by category / group.
- **Trends** — month-over-month evolution.
- **Projection** — extrapolation based on recurring rules and recent averages.
Use the period picker at the top to switch month / quarter / year / custom.

## Pending (/pending) [#pending-pending]

Four tabs:
- **Pending** — imported entries waiting for you to confirm or reject. Not yet booked.
- **Open IOUs** — booked transactions you flagged as reimbursable that aren't settled yet, grouped by person, largest open amount first. When someone owes you several entries, **All paid back** records one repayment for all of them.
- **Rejected** — entries you rejected, kept for audit, restorable.
- **Confirmed** — entries you already confirmed, shown for traceability. The real transaction lives in Transactions.

In the table under *Pending* you tick rows and confirm or reject them in one go; the **check mark** on a row (*Confirm* on a phone) confirms just that one, and **Edit** opens it in the booking form, to split it for example. The icon in front of the amount shows the type (expense, income, transfer) and changes it; for a transfer you pick the target account instead of a category, and the amount received when the currencies differ. A place you set can be removed with the small **×** on the place icon.

What you change in a row is saved as you go, so you can open a row in the booking form, switch views or close the page without losing it. A changed row carries a small pen icon: it shows what the row looked like when it arrived, and **Restore original** puts the whole row back.

Description and remarks suggest what you have used before as you type, like the Add form: earlier descriptions, and after `#` your tags.

When an entry arrives without a category, the app suggests how it could be booked: first from your bookings of the past year (above all from how you booked the same notification text before), otherwise through the AI task *Suggestions for pending transactions*. Suggestions sit as dashed chips under the fields, one each for description, category, remark, tags and place. The icon says where it came from: the clock for *Booked like this before*, ✨ for an AI guess. Point at a chip to see its full text and, for an AI guess, the confidence in percent; on a phone the full text is always shown. Tapping a chip takes just that value, **Apply suggestions** takes them all at once; the app changes nothing by itself. **Suggest details** checks every entry again.

When money comes in that looks like somebody paying you back, the entry shows **Repays: …?** with the reason. **Link** notes the expense on the entry (_Will repay: …_), **Choose another expense** lets you pick from your open ones, and **×** drops the suggestion. If several payments fit the same expense, a bar above the table offers **Link all**. The link itself is made when you confirm the entry. Only expenses marked as _reimbursable_ that are still open come into question. More on this under [Statements](/en/statements#repayments).

## Reconcile (/reconcile) [#reconcile-reconcile]

This is where you check that the app knows the same balance for an account as your bank does. Pick the account at the top; below are two tabs. Not to be confused with the **Statements** import page, where you read in a whole statement line by line.

**Statements** lists the bank balances you entered with **Add statement** (account, date, balance on the statement, optionally a note and attachments) or that came in through the API. Each row shows the statement balance, the balance the app **computed** for the same day, and the **difference**.
- When the difference is zero, **Mark as matched** closes the statement.
- When a difference remains that you can't find, **Post compensation** records an income or expense of exactly that amount on the statement's date, in the category *Reconciliation adjustment* or in a category or open scope you choose. Cash missing after a holiday can go to that trip's scope, for example. If you post again later, the new compensation replaces the old one. If you delete the statement later, the app asks whether to keep the compensation.
- The computed balance here also counts recurring bookings that are due but not posted yet. *History* counts posted bookings only, so the two can differ on the same day.

**History** shows an account's **daily balances**: one row per day with bookings, unposted items or a recorded statement, newest first, 60 days at a time. **Load older** fetches the next 60, and the opening balance is at the very bottom.
- The columns are **Change** (the day's bookings together), **End-of-day balance** and **Bank (statement)** with the difference or *Matches*.
- A day where the bank differs has a red background. The **red bar** on the left edge marks the day it starts to differ, after a statement that still matched. That is where to look for the mistake.
- Tapping a day shows its bookings. Each opens the booking form, and saving brings you back here.
- Only **posted** bookings count, as in the account balances. Pending confirmations (under *Pending*) and due standing orders carry a ⚠ on their day. Point at the ⚠ (tap it on a phone) to see every unposted item up to that day, the posted balance and the **balance incl. unposted**.

How to track down a mistake with it is under [Checking a balance against the bank](/en/workflows#checking-a-balance-against-the-bank).

## Scopes (/scopes) [#scopes-scopes]

Create, edit and switch your scopes (trips, projects, shared households). The active scope is shown as a chip in the header and influences the dashboard, the add-form, and category defaults.

## Foreign currencies (/currencies) [#foreign-currencies-currencies]

Reached from **Settings → Accounts** once an account has a currency other than your main one. At the top, each account shows what it holds, what that cost you in the main currency, what it is worth today, and the average rate. The value of an opening balance can be changed here at any time. What the stored value means is under [Foreign currencies](/en/concepts#foreign-currencies).

**Convert existing bookings:** Bookings from before the app stored values count 1:1 until you review them here; the dashboard, budgets and scopes point it out. The same goes for a new account with an opening balance. The page suggests a value for every booking and shows the old and new figures of your budgets and scopes under **What changes**. You can type over any value. Nothing changes until you press **Apply**. Closed scopes stay closed; the difference goes to their funding category.

**Recalculate:** If you add or change a withdrawal later, the page suggests new values for the bookings it affects. Nothing changes by itself.

**Guessed values:** If the app finds no rate for a booking, it guesses the value from your nearest exchange, or else 1:1, and tries to fetch the rate the next time you open it. If that fails, the dashboard, budgets and scopes say so, and the booking is listed here as *Guessed* until you enter or confirm its value.

## Settings (/settings) [#settings-settings]

All configuration:
- **Preferences** — language, date format, appearance and currency. The currency is fixed from the first booking on, because a change would not convert your budgets; accounts can still have other currencies.
- **Accounts** — your real-world accounts. Only an empty account can be archived; if it still holds money, the app asks where the rest goes: to another account in the same currency, or as an expense or income into a category (an expired gift card, say, or a forgiven debt).
- **Categories & envelopes** — what you spend on and your monthly plan. It has its own month stepper: the amounts belong to the month you pick. The pencil next to the name renames an envelope; its bookings and amounts stay with it. Groups have the same pencil. When an envelope has bookings or a budget in the current month, **archiving** it asks first: it leaves the budget overview and the month editor, its bookings stay, and this month's budget is still settled at month end as before.
- **Savings & sweeps** — where leftover budget goes at month-end.
- **Recurring rules** — auto-posting transactions.
- **API tokens** — for the public REST API.
- **Nextcloud** — connect cloud storage for attachments.
- **AI assistant** — connections to a model of your own, and which task is bound to which.
- **AI usage** — leads to the page with token usage by connection, model or feature ([more](/en/ai#usage)).
- **AI activity log** — every request to your provider, with previews of what was sent.
- **Webhooks** — notify an external address whenever a transaction is created.
- **Integrations** — sign-in through an OIDC provider.
- **Linked accounts** — the sign-in methods on your account.
- **Capture location** — the switch for location data; off by default.
- **Audit log** — recent changes.
- **Export / import** — move your data in or out (also useful for self-hosting).
- **About** — which version and commit is running.

