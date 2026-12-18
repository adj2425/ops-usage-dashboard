# Notes for reviewers

## How this was built

Most of the code was written with Codex / an AI agent (as the brief suggested). Rough split:

- **AI:** project layout, server, cleaning helpers, dashboard UI, tests, first pass at copy
- **Me:** which KPIs matter for a 10-minute morning, push back on overbuilding, the Oct 19 remapping call, and this write-up

I asked for a plan first, then cut scope: no frameworks, no npm deps, one `npm start`. Core first; stretches only where they stayed cheap.

## Decisions I made (not the model)

1. **Error rate > raw error count** — volume differs a lot by service; rate is comparable.
2. **Spend + p95** — money and latency are the other two “should I dig in?” signals.
3. **Remap Oct 19 `Payments-API` → `web-gateway`** — payments never sits near 588k req / ~46ms p95 in this set; gateway is missing that day. Safer than leaving a fake payments spike.
4. **Exclude bad fields, don’t drop whole rows** — null p95 / negative cost still have useful request/error data.

## Where I stopped

Skipped auth, DB, charts library, and deploy. Enough for the brief; an hour-ish build.
