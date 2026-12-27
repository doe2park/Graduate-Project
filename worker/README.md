# Campus Chatbot Worker (Phase 2)

Cloudflare Worker that powers the Berkeley Campus Digital Twin chatbot. It proxies questions to Workers AI (Llama 3.1 8B Instruct) with a structured system prompt that produces museum-label tone answers and optional map-action markers the client can dispatch.

## What changed vs Phase 1

**Phase 1** (deployed worker, simple proxy): took `{question, context}`, returned a text reply. No memory, no action dispatch, no tone constraints.

**Phase 2** (this file): takes `{question, history, context, lang}`, returns `{answer, actions[], model, latency_ms}`. The LLM can emit action markers (`<<ZOOM:id>>`, `<<FILTER:Category>>`, `<<RESET>>`, `<<TREND:id>>`) that the worker parses, validates against whitelists, and returns to the client as a structured `actions` array. The client executes them against `window.campusMap`. The system prompt enforces a grounded, emoji-free museum-label tone.

## Deploy

From the repo root:

```
cd worker
wrangler deploy
```

This deploys as the existing name `campus-chatbot` so the live map picks up the new brain with no client config change. Verify with:

```
curl -X POST https://campus-chatbot.ucb-dt.workers.dev \
  -H 'content-type: application/json' \
  -H 'origin: https://doe2park.github.io' \
  -d '{"question":"show only Engineering"}'
```

The `origin` header is needed: the worker answers 403 to requests without an allowed origin (`ALLOWED_ORIGINS` in the source). It keeps other web pages out; it is not a password, any script can send it. The usage limits below are what protects the account.

Expected shape:

```json
{
  "answer": "<div class=\"tb-kicker\">Filter</div>...",
  "actions": [{ "type": "filter", "arg": "Engineering" }],
  "model": "@cf/meta/llama-3.1-8b-instruct",
  "latency_ms": 480
}
```

## Usage limits

| What | Limit | Answer when over |
|---|---|---|
| Request body | 32 kB | 413 |
| One caller (IPv4 address or IPv6 /64) | 6 a minute, 30 a day | 429 + `Retry-After` |
| Everybody together | 100 a day (UTC) | 429 + `Retry-After` |
| Limit not configured or not reachable | nothing is sent to the model | 503 |

People behind one shared address (campus Wi-Fi, a phone network) share the per-caller count. The map falls back to its built-in answers on any of these errors.

The counts are kept by the `ChatQuota` Durable Object (SQLite storage, part of the Workers Free plan). It stores a salted hash of the caller for the current UTC day only. The counts can be changed without code, in `wrangler.toml`:

```toml
[vars]
CHAT_ALL_PER_DAY = "60"
```

The numbers fit the free allocation of 10,000 neurons a day: a full-size question costs about 200, a usual one well under 100. On the Workers Paid plan usage above the allocation is billed, so also set a billing notification there.

**Before the first deploy with these limits:** the Durable Object is created by `wrangler deploy` from the `[[migrations]]` entry in `wrangler.toml` (both config files carry the same one; no plan change, no dashboard step). A deploy without that entry leaves the worker answering 503.

## Untrusted input

`context` and `history` are written by the caller. `context` is passed to the model as a user message between `<page_data>` tags, never as part of the system prompt, with action markers removed. This lowers the risk of prompt injection; it cannot exclude it, so what a reply can do stays limited: four map actions checked against fixed lists, and HTML that the page sanitises.

## Tool vocabulary

- `ZOOM:{id}` — fly map to a single building. `id` must be one of `grimes, davis, cory, soda, etch, hmm, hesse, jacobs, sutardja, mclaughlin, stanley, tan, latimer, evans, birge, hilde, wheeler, dwinelle, moses, south, barrows, stephens, wurster, giannini, california, mlk, rsf, chavez, sproul, doe, moffitt, uhall, zeller, donner, mulford, northgate, haas, morgan, bww, lksc, vlsb`.
- `FILTER:{Category}` — filter markers. `Category` must be one of `Engineering, Science, Humanities, Professional, Libraries, Student Life, Other`.
- `RESET` — clear filters, recenter map.
- `TREND:{id}` — render 24h sparkline inline in the answer.

Invalid markers are silently dropped by the worker before reply returns.

## Multi-turn memory

The client sends the last 6–8 message pairs in `history`. The worker clips each to 1200 chars and caps total history at 8 entries to keep Llama prompts small.

## Language detection

If the incoming question contains Korean (Hangul) characters, the system prompt switches to Korean mode. Otherwise it uses `body.lang` or defaults to English.
