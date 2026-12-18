# Ops usage dashboard

Morning page for an operations lead: thirty days of usage across eight services, boiled down to a few numbers they can act on in about ten minutes.

## Run (one command)

Requires **Node.js 18+**. No extra packages to install.

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000).

```bash
npm test
```

## What’s on the page

**Core**

- Small HTTP API (`/api/dashboard`, `/api/meta`, `/api/health`) plus a single static page
- Three decision KPIs: **error rate**, **spend in range**, **avg p95 latency**
- **Filter by service**

**Stretches included**

- Date range filter + search (service / region / date)
- Auto insights (services getting worse, highest error rate, costliest)
- Click a service row for a daily error-rate sparkline
- Tests for cleaning, filtering, trend detection, and the real dataset

## Data issues I handled

| Issue | What I did |
| --- | --- |
| Duplicate `payments-api` row on `2026-10-12` | Deduped on `date + service + region` |
| `Payments-API` casing | Normalized service names to lowercase |
| `Payments-API` on `2026-10-19` (~588k req, p95 ~46ms) while `web-gateway` is missing that day | Remapped to `web-gateway` (metric fingerprint matches gateway, not payments) |
| `p95_ms: null` (media-resize, auth-api) | Kept the row; excluded nulls from latency averages |
| Negative `cost_usd` (search, `2026-10-09`) | Kept the row; excluded negative costs from spend totals |

Cleaning lives in `server/data.js` and is summarized under **Data notes** on the page.

## Project layout

```
data/service-usage.json   # source dataset
server/data.js            # clean + aggregate
server/index.js           # API + static file server
public/                   # dashboard UI
test/data.test.js         # node:test suite
```

## One thing I’d change

I’d add a short **“yesterday vs 7-day baseline”** strip per service (error rate and cost) so the morning glance answers “is today weird?” without opening the sparkline. Right now trends compare the first vs second half of whatever date range is selected, which is useful for degradation but less crisp for a daily ritual.
