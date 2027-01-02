---
title: Public API
description: >-
  Submit transactions from outside and read your ledger — tokens, idempotency
  and the limits you should know before you write a script.
sidebar:
  icon: plug
---
Under `/api/public/*` there is a REST interface that lets a script, an automation service or an app submit transactions and read your ledger. This is how the lines from [FinReader](/finreader) get into the app.

**The endpoints themselves are deliberately not listed here.** They are described in an OpenAPI file that is generated from the code and is therefore always up to date — a copy here would be wrong within a month. To try things out:

- **Swagger UI:** [cash-flow.wi-wo.ch/api/public/docs](https://cash-flow.wi-wo.ch/api/public/docs)
- **Raw specification:** `/api/public/openapi`

This page covers what the specification does not, and what does not change.

## Authentication [#authentication]

You create a token under **Settings → API Tokens**. It is shown **once**; after that only a hash of it remains in the database, and nobody — not even the person running the instance — can show it to you again. Lost means reissued.

Send it along as a bearer token:

```
Authorization: Bearer cfjm_your-token
```

## What a token may do [#no-scopes]

You choose this when you create a token, along with how long it is valid, and can change it later in the list of tokens. Each level includes the ones above it:

| Level | May |
| --- | --- |
| **Read** | look up everything in your account |
| **Read and propose** | also submit pending transactions, and amounts for recurring bills; an agent can also change and reject pending ones |
| **Read and book** | also book directly; through an agent also book pending entries, due payments and statement lines, link repayments and create recurring rules |
| **Everything** | through an agent also change and delete booked transactions, rules, budgets, accounts, categories and scopes; through the API also delete pending transactions, attach files, and record and import statements |

A call the level does not cover gets status **403**. Tokens from before there were levels can do everything and have no end date.

A token always sees your whole account; you cannot limit it to one bank account. Create a separate one per client, so you can revoke one without affecting the others. Revoking and changing the level take effect on the next call. An agent may have to reconnect before it sees what is new. If you allow more, that applies everywhere you entered this token; if it may have fallen into the wrong hands, create a new one instead.

## 300 calls per minute [#no-rate-limiting]

Each token may make 300 calls per minute. After that the API answers with status **429**, and `Retry-After` says how many seconds to wait.

## Sending twice is safe [#idempotency]

Transactions that you submit as *pending* can be made unique with two fields:

- `external_source` — who sent them, e.g. `FinReader`
- `external_ref` — your own ID for this particular operation

If the same combination arrives a second time, the app does **not** create a second line. It returns the existing one, with `deduplicated: true` and status **200** instead of 201.

This is the saving grace for any client with a shaky connection: timeout while sending, send again, no duplicate. Without `external_ref` there is no such protection — then every call is a new transaction.

There is one exception: **you may send a better location afterwards.** A phone at a till often has no usable fix yet when the notification fires. Send the same row again seconds later with a meaningfully tighter reading and it replaces the stored one, with `location_updated: true` in the response. Only while the row is still pending, only when the new accuracy really is better — a redelivery whose reading merely wobbles by a few metres changes nothing — and only the location. Amount, description and category stay as they arrived: those are what you see when you review it.

Deletion works through the same combination. A line that has already been **confirmed** can no longer be deleted (status 409): it has become a real transaction, and that belongs to you, not to the client.

## Searching transactions and linking files [#search-and-attach]

`GET /api/public/transactions` searches your confirmed transactions by date range (required, at most 400 days), amount, text and account; a split transaction comes back as one entry with the summed amount, its parts listed with description and amount in `split_parts`. `POST /api/public/attachments` accepts an `external_id` (e.g. the Nextcloud file ID) and then links the same file to the same transaction only once, so retrying is safe.

## Importing statements [#import-statements]

`POST /api/public/statement-imports` imports an account statement that is in your Nextcloud: you send the path, the account and an `external_id`, and the app fetches the file itself. With a `file_id` it finds the file even if your Nextcloud user has it in another place, such as a shared folder. The answer comes at once with status **202** and the file is read afterwards; the result is under [Statements](/statements#sent-by-another-app). The same `external_id` does not create a second import. If the first one failed, the file is read again.

`POST /api/public/account-matches` tells which accounts the numbers on a statement fit. With `account_numbers` on the import, the app remembers the numbers for the chosen account.

## What gets booked [#nothing-is-booked]

A transaction sent to `/api/public/pending-transactions` lands under **Pending** and waits. Category, description and note can be suggested, from your own history or by the AI assistant, but nothing is booked until you confirm. See [Pending transactions](/screens#pending-pending).

`POST /api/public/transactions` is different: it **books at once**. It needs a token that may book.

## Connecting your own AI agent [#agents]

An agent such as Claude Code, Hermes or OpenCode can use Cash-Flow through MCP, a common standard for this. The address is `https://cash-flow.wi-wo.ch/mcp`, and it signs in with a token as above. The agent can look up accounts, budgets, transactions, totals, IOUs, recurring rules, pending entries and imported statements. Depending on the token it can also propose or book transactions. It can link repayments to an expense and, with *Read and book*, create recurring rules. With *Everything* it can also change, split and delete booked transactions, remove repayment links, change or stop rules, set budgets, move savings, write off IOUs, delete imported statements, and add, change, archive or delete accounts, categories, groups and scopes. It can never change tokens, AI connections, webhooks or how you sign in.

An example: "Check my latest Visa statement for missing transactions and propose them." The agent compares the lines with your transactions and fills in description, category and tags, or suggests an existing transaction as the match. You see this under [Statements](/statements) and book or confirm it there. The statement has to be imported first.

Another one: "I paid 150 for groceries at the scout camp, and 12 people each paid me back 12. Enter all of it." The agent proposes the expense as reimbursable and one income per person. Under [Pending](/pending) each income says what it repays. Confirm them in any order, and the app links them. What is still open stays under your open IOUs. With a token that may book, the agent can also link entries you booked earlier.

Or: "Set up my phone bill, 39 a month on the 25th." This needs *Read and book*, because the rule books by itself later. The agent says whether each payment is booked automatically or waits for your confirmation, and a rule never starts in the past. You change or stop it in Settings under *Recurring transactions*, or you tell an agent whose token allows *Everything*.

### Before you connect one [#agent-safety]

- **What the agent reads goes to the provider of its model.** Choose one you trust with your finances.
- **Start with *Read*.** Text in a transaction can come from a shop or a bank and could try to mislead an agent, above all one that can also browse or send mail.
- **With *Read and book*, the app does not ask you again.** An entry with the same date, amount and account as an existing one is refused until the agent says it is a different one.
- **With *Everything* it can also delete, and that cannot be undone.** Risky tools are marked as such for the agent, and it is told to say what it will change and to wait for your yes. Whether it does depends on the model, so keep your agent's own prompt before such tools switched on. *Settings → Audit log* shows what it changed, with the old values.

### Setting it up [#agent-setup]

First create a token under *Settings → API tokens*, then set up your agent:

#### Claude Code [#agent-claude-code]

```
claude mcp add --transport http cash-flow https://cash-flow.wi-wo.ch/mcp \
  --header "Authorization: Bearer cfjm_your-token"
```

#### Hermes Agent [#agent-hermes]

Hermes asks whether the server needs authentication, then for the token, and then shows the tools it found:

```
hermes mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp --auth header
```

Or by hand: put the token in `~/.hermes/.env` as `CASH_FLOW_TOKEN=cfjm_your-token`, and this in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  cash-flow:
    url: "https://cash-flow.wi-wo.ch/mcp"
    headers:
      Authorization: "Bearer ${CASH_FLOW_TOKEN}"
```

`hermes mcp test cash-flow` checks the connection. In a running chat, `/reload-mcp` loads the new server.

#### OpenCode [#agent-opencode]

In `opencode.json`, with the token in the environment variable `CASH_FLOW_TOKEN`:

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

The variable only has to exist for your own user. On Windows, set it with `setx CASH_FLOW_TOKEN "cfjm_your-token"` and then open a new terminal. Without a variable: put the token in a file and write `{file:~/.secrets/cash-flow}` instead of `{env:CASH_FLOW_TOKEN}`.

#### OpenClaw [#agent-openclaw]

```
openclaw mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp \
  --transport streamable-http --header "Authorization=Bearer cfjm_your-token"
```

Do not leave out `--transport`: without it, OpenClaw uses an older connection type that Cash-Flow does not offer.

#### Codex [#agent-codex]

The token is in the environment variable `CASH_FLOW_TOKEN`:

```
codex mcp add cash-flow --url https://cash-flow.wi-wo.ch/mcp \
  --bearer-token-env-var CASH_FLOW_TOKEN
```

#### Gemini CLI [#agent-gemini]

```
gemini mcp add --scope user --transport http \
  --header "Authorization: Bearer cfjm_your-token" \
  cash-flow https://cash-flow.wi-wo.ch/mcp
```

Gemini CLI connects only in folders that you marked as trusted.

#### Other agents [#agent-other]

Any agent works that can connect to an MCP server over HTTP ("Streamable HTTP") and send its own header. It needs the address above and the header `Authorization: Bearer cfjm_your-token`.

Agents that need a sign-in page instead of a token, such as the Claude app and ChatGPT, cannot connect yet.

## Three endpoints belong to operations [#operator-endpoints]

`/api/public/metrics`, `/api/public/prune-audit` and `/api/public/process-recurring` take **no** personal token, but a server secret from the environment variables. They are meant for cron jobs and monitoring, not for clients; if the variable is not set, they respond with 503 rather than standing open. Details are in the [project README](https://github.com/Jonas-Marty/cash-flow-jm#6-observability).

## When something goes wrong [#errors]

Errors come back as JSON, `{"error": "..."}`. For invalid fields, `details` says which field was rejected and why. Internal database errors are logged but not returned — the instance log says more than the response does.
