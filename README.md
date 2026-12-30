# Vesper

**A coding agent that remembers why.**

Vesper is a command line companion on [0GM-2.0](https://pc.0g.ai/models/0gm-2.0) that keeps your coding decisions, the
attempts you reverted, and the reasons for both. Git shows what changed. Vesper is for the question you ask weeks later:
why did we choose this, and did we already try the other way?

- **Record** a choice with `/decision` or an undone attempt with `/revert`, in a streamed chat.
- **Save** the log to 0GM-2.0's long-term memory in one call.
- **Recall** it later from a fresh call with no history.
- **Search** the exact entries in your local log through function calling.

Built for [Advent of 0G](https://advent.0g.ai) on the
[Advent of 0G starter kit](https://github.com/0gfoundation/advent-of-0g-starter). TypeScript, Node 22 or newer, the
official `openai` package.

## Set up

```sh
git clone https://github.com/nospam770/advent-of-0g
cd advent-of-0g
npm install
cp .env.example .env   # then paste your key: ZG_API_KEY=...
npm run chat
```

Create your API key at [pc.0g.ai](https://pc.0g.ai/dashboard/api-keys). If you are doing Advent of 0G, use the same
account you claimed your calendar with: that is where your compute credit lands.

The name, system prompt and `sourceId` live in `agent.config.json`.

### Keep the campaign header

Every request sends the header `X-0G-Source-Id` with the `sourceId` from `agent.config.json` (`advent-of-0g`). It is
set once, as `defaultHeaders` on the client in `src/lib/client.ts`. **Never remove it or change the `sourceId`: that
header is how your doors get stamped.** If you write your own client, send the same header.

## Chat: record decisions and reverts

```sh
npm run chat
npm run chat -- --resume 10   # start with the last 10 logged turns
```

A streamed, multi-turn chat. Type normally, or use a command:

| Command | What it does |
|---|---|
| `/decision <text>` | Sends a choice and its reason, tagged `[DECISION]` |
| `/revert <text>` | Sends what you undid and why, tagged `[REVERTED]` |
| `/resume [n]` | Brings the last `n` turns of earlier sessions into this chat (default 6) |
| `/history [n]` | Shows the last `n` logged turns (default 6) |
| `/stats` | Counts turns and estimated tokens, and progress toward the 65,536-token memory write |
| `/help` | Shows the list |
| `/exit`, `/quit` | Stops |

For example:

```text
/decision Use SQLite over Postgres: one user, one file, no server to run.
/revert Dropped the Redis cache: invalidation bugs cost more than the queries it saved.
```

Only normal messages, `/decision` and `/revert` call the model. The other commands run locally.

- Your messages and Vesper's replies are appended to `data/log.jsonl`. Resumed turns are not logged a second time.
- `--resume` without a number uses the last 6 turns.
- Input is read as a queue, so lines you type while a reply streams are kept, and piped input works too.

## Save: write to long-term memory

```sh
npm run save -- --with notes.md
# No long notes? Use both sample stories
npm run save -- --with samples/a-christmas-carol.txt samples/the-cricket-on-the-hearth.txt
```

0GM-2.0 writes memory when one multi-turn call passes 65,536 tokens. `npm run save` builds that one call from
`data/log.jsonl` plus your files, split into parts of about 4,000 tokens. It shows the estimated tokens and cost and asks
before it sends.

- It only sends between 66,000 and 250,000 estimated tokens. If you are short, it tells you how many more you need and
  offers to add a sample story when that is enough.
- One sample alone (about 40,000 tokens) is too short. The samples are optional: your own notes make a better memory.
- Each save is recorded in `data/saves.jsonl`.

## Ask: recall from a fresh call

```sh
npm run ask -- "Why did we choose SQLite?"
```

Sends only your question: no history, no system prompt and no local log. What comes back about your past work comes from
0GM-2.0's memory, so run it after a save. It prints the answer and how long it took. Lookups take seconds on a small
memory and longer on a big one.

## Tool: search the exact entries

```sh
npm run tool
npm run tool -- "Which attempts did I revert, and why?"
```

A function-calling loop: the model picks a tool, `src/tool.ts` runs it and sends the result back, and the model answers.
The tools are in `src/lib/tools.ts`:

| Tool | Arguments | What it does |
|---|---|---|
| `search_decisions` | `query`, `kind` (`all`, `decision` or `revert`), `limit` (1 to 50, default 10), all optional | Finds `[DECISION]` and `[REVERTED]` entries in `data/log.jsonl` by keyword or exact phrase. Returns them word for word with their dates, keeping the most recent matches |
| `add_to_gift_list` | `person`, `gift` | Adds a gift idea to `data/gifts.json` |

`ask` recalls from the model's memory. `search_decisions` reads your local log, so it also finds entries you have not
saved yet. To add a tool, put it in `TOOLS` and in `runTool`.

## All commands

| Command | What it does |
|---|---|
| `npm run chat` | Streamed multi-turn chat with `/decision` and `/revert`, logged to `data/log.jsonl` |
| `npm run save -- --with <files...>` | One multi-turn call from your log plus files, to write memory |
| `npm run ask -- "question"` | A fresh call with no history |
| `npm run tool` | Function calling with `search_decisions` and `add_to_gift_list` |
| `npm run clear` | Asks to confirm, then sends `<<MSA_CLEAR_MEMORY>>`. This wipes the whole account's memory |
| `npm test` | 52 offline unit tests. No network or API calls |
| `npm run typecheck` | TypeScript check. No network or API calls |

## Good to know

- **`.env` and `data/` are gitignored**, so your key, chat log, save records and gift list stay out of your repo. What
  you send in `chat`, `save`, `ask` and `tool` still goes to the 0G API: do not put secrets in a decision.
- **Memory belongs to your account.** Each account has its own memory, and nothing in it is shared with another
  account. Everything saved under an account can turn up in its answers, so keep one account per project.
- **Anyone chatting with your agent writes into it.** Memory is written from what is said to the model with your key.
- **Unused memory expires after 30 days.** Any model use within 30 days renews it to a full 30 days.
- **Recall is strong but not complete.** Ask one specific question at a time.
- **Clearing.** `npm run clear` sends `<<MSA_CLEAR_MEMORY>>` as the whole message, which deletes all memory saved under
  that account. There is no undo.
- **Prices.** Memory is billed separately from inference: you pay to write it and to keep it, and reading it back is
  free. `prices.json` holds the prices `npm run save` uses for its estimate. Update it from
  [pc.0g.ai/models/0gm-2.0](https://pc.0g.ai/models/0gm-2.0).

## Licence

[MIT](LICENSE)
