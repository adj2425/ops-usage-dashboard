# Ops usage dashboard

Page an ops lead opens first thing: 30 days of usage for 8 services, in ~10 minutes.

Built mostly with Codex / an AI coding agent (scaffold, cleaning, API, UI, tests). I steered the plan, picked the KPIs, and decided how to treat the weird rows — especially the Oct 19 `Payments-API` remapping. Details in `NOTES.md`.

## Run

Node 18+. No install step.

```bash
npm start
```

Then open http://localhost:3000

```bash
npm test
```

## What’s here

**Asked for (core)**

- Small API + one page
- Three numbers: error rate, spend, avg p95
- Filter by service

**Optional stretches I kept**

- Date range + search
- Page calls out services getting worse
- Tests on the data handling

## Rough edges in the data

| What I noticed | What I did |
| --- | --- |
| Duplicate `payments-api` on 2026-10-12 | Drop duplicate (`date + service + region`) |
| `Payments-API` vs `payments-api` | Lowercase service names |
| Oct 19 `Payments-API` (~588k req) while `web-gateway` is missing that day | Treat as mislabeled `web-gateway` |
| `p95_ms: null` | Keep row; skip nulls in latency avg |
| Negative `cost_usd` on search | Keep row; skip negatives in spend |

Logic is in `server/data.js`. The page shows a short “Data notes” line with counts.

## Layout

```
data/service-usage.json
server/data.js      # clean + aggregate
server/index.js     # API + static files
public/             # UI
test/data.test.js
NOTES.md            # how I used AI + what I’d change
```

## One thing I’d change next

A “yesterday vs last 7 days” strip. Half-vs-half trend is fine for “getting worse,” but a morning ritual wants “is today weird?” first.
