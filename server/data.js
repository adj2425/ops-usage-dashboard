/**
 * Load, clean, and aggregate imperfect service-usage records.
 *
 * Data issues handled (documented in README):
 * 1. Duplicate rows (same date + service + region)
 * 2. Inconsistent service casing ("Payments-API" vs "payments-api")
 * 3. Suspected mislabel: "Payments-API" on 2026-10-19 matches web-gateway scale
 *    and fills the day web-gateway is missing
 * 4. null p95_ms — excluded from latency averages
 * 5. Negative cost_usd — excluded from cost totals
 */

const fs = require("fs");
const path = require("path");

const DATA_PATH = path.join(__dirname, "..", "data", "service-usage.json");

function normalizeServiceName(name) {
  if (typeof name !== "string") return "unknown";
  return name.trim().toLowerCase();
}

/**
 * Heuristic: Oct 19 "Payments-API" row looks like web-gateway
 * (web-gateway is missing that day; request volume / p95 / cost match gateway).
 */
function resolveService(raw) {
  const normalized = normalizeServiceName(raw.service);
  if (
    normalized === "payments-api" &&
    raw.date === "2026-10-19" &&
    typeof raw.requests === "number" &&
    raw.requests > 200000
  ) {
    return { service: "web-gateway", remappedFrom: "Payments-API" };
  }
  return { service: normalized, remappedFrom: null };
}

function cleanRecords(rawRows) {
  const issues = {
    duplicatesRemoved: 0,
    nullP95: 0,
    negativeCost: 0,
    remappedServices: 0,
    casingNormalized: 0,
  };

  const seen = new Set();
  const cleaned = [];

  for (const raw of rawRows) {
    const { service, remappedFrom } = resolveService(raw);
    if (remappedFrom) issues.remappedServices += 1;
    if (
      typeof raw.service === "string" &&
      raw.service !== service &&
      !remappedFrom
    ) {
      issues.casingNormalized += 1;
    }

    const key = `${raw.date}|${service}|${raw.region || ""}`;
    if (seen.has(key)) {
      issues.duplicatesRemoved += 1;
      continue;
    }
    seen.add(key);

    const p95 = raw.p95_ms;
    const hasP95 = typeof p95 === "number" && Number.isFinite(p95);
    if (!hasP95) issues.nullP95 += 1;

    const cost = raw.cost_usd;
    const hasCost = typeof cost === "number" && Number.isFinite(cost) && cost >= 0;
    if (typeof cost === "number" && cost < 0) issues.negativeCost += 1;

    const requests = Number(raw.requests) || 0;
    const errors = Number(raw.errors) || 0;

    cleaned.push({
      date: raw.date,
      service,
      region: raw.region || "unknown",
      requests,
      errors,
      p95_ms: hasP95 ? p95 : null,
      cost_usd: hasCost ? cost : null,
      _flags: {
        nullP95: !hasP95,
        negativeCostExcluded: typeof cost === "number" && cost < 0,
        remappedFrom,
      },
    });
  }

  cleaned.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.service.localeCompare(b.service);
  });

  return { records: cleaned, issues };
}

function inDateRange(date, from, to) {
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function matchesSearch(record, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    record.service.includes(needle) ||
    record.region.toLowerCase().includes(needle) ||
    record.date.includes(needle)
  );
}

function filterRecords(records, { service, from, to, q } = {}) {
  return records.filter((r) => {
    if (service && service !== "all" && r.service !== service) return false;
    if (!inDateRange(r.date, from, to)) return false;
    if (!matchesSearch(r, q)) return false;
    return true;
  });
}

function errorRate(errors, requests) {
  if (!requests) return 0;
  return (errors / requests) * 100;
}

function summarize(records) {
  let requests = 0;
  let errors = 0;
  let cost = 0;
  let p95Sum = 0;
  let p95Count = 0;
  const dates = new Set();
  const services = new Set();

  for (const r of records) {
    requests += r.requests;
    errors += r.errors;
    if (r.cost_usd != null) cost += r.cost_usd;
    if (r.p95_ms != null) {
      p95Sum += r.p95_ms;
      p95Count += 1;
    }
    dates.add(r.date);
    services.add(r.service);
  }

  return {
    totalRequests: requests,
    totalErrors: errors,
    errorRatePct: round(errorRate(errors, requests), 3),
    totalCostUsd: round(cost, 2),
    avgP95Ms: p95Count ? round(p95Sum / p95Count, 1) : null,
    dayCount: dates.size,
    serviceCount: services.size,
  };
}

function byService(records) {
  const map = new Map();

  for (const r of records) {
    if (!map.has(r.service)) {
      map.set(r.service, {
        service: r.service,
        requests: 0,
        errors: 0,
        cost: 0,
        p95Sum: 0,
        p95Count: 0,
        days: new Set(),
        series: [],
      });
    }
    const s = map.get(r.service);
    s.requests += r.requests;
    s.errors += r.errors;
    if (r.cost_usd != null) s.cost += r.cost_usd;
    if (r.p95_ms != null) {
      s.p95Sum += r.p95_ms;
      s.p95Count += 1;
    }
    s.days.add(r.date);
    s.series.push({
      date: r.date,
      requests: r.requests,
      errors: r.errors,
      errorRatePct: round(errorRate(r.errors, r.requests), 3),
      p95_ms: r.p95_ms,
      cost_usd: r.cost_usd,
    });
  }

  return [...map.values()]
    .map((s) => {
      s.series.sort((a, b) => (a.date < b.date ? -1 : 1));
      const trend = detectWorsening(s.series);
      return {
        service: s.service,
        requests: s.requests,
        errors: s.errors,
        errorRatePct: round(errorRate(s.errors, s.requests), 3),
        costUsd: round(s.cost, 2),
        avgP95Ms: s.p95Count ? round(s.p95Sum / s.p95Count, 1) : null,
        dayCount: s.days.size,
        trend,
        series: s.series,
      };
    })
    .sort((a, b) => b.errorRatePct - a.errorRatePct);
}

/**
 * Compare recent half of the window to earlier half on error rate + p95.
 * Flags services that are clearly getting worse.
 */
function detectWorsening(series) {
  if (series.length < 6) {
    return { status: "insufficient_data", label: "Not enough data", score: 0 };
  }

  const mid = Math.floor(series.length / 2);
  const earlier = series.slice(0, mid);
  const recent = series.slice(mid);

  const earlierErr = avg(earlier.map((d) => d.errorRatePct));
  const recentErr = avg(recent.map((d) => d.errorRatePct));
  const earlierP95 = avg(earlier.map((d) => d.p95_ms).filter((v) => v != null));
  const recentP95 = avg(recent.map((d) => d.p95_ms).filter((v) => v != null));

  const errDelta = earlierErr === 0 ? (recentErr > 0 ? 100 : 0) : ((recentErr - earlierErr) / earlierErr) * 100;
  const p95Delta =
    earlierP95 == null || earlierP95 === 0 || recentP95 == null
      ? 0
      : ((recentP95 - earlierP95) / earlierP95) * 100;

  // Weighted: error rate matters more for ops mornings
  const score = errDelta * 0.7 + p95Delta * 0.3;

  let status = "stable";
  let label = "Stable";
  if (score >= 25) {
    status = "worsening";
    label = "Getting worse";
  } else if (score <= -20) {
    status = "improving";
    label = "Improving";
  }

  return {
    status,
    label,
    score: round(score, 1),
    errorRateDeltaPct: round(errDelta, 1),
    p95DeltaPct: round(p95Delta, 1),
    earlierErrorRatePct: round(earlierErr, 3),
    recentErrorRatePct: round(recentErr, 3),
  };
}

function findInsights(serviceSummaries) {
  const insights = [];

  const worsening = serviceSummaries
    .filter((s) => s.trend.status === "worsening")
    .sort((a, b) => b.trend.score - a.trend.score);

  for (const s of worsening.slice(0, 3)) {
    insights.push({
      type: "worsening",
      severity: s.trend.score >= 50 ? "high" : "medium",
      service: s.service,
      message: `${s.service} is getting worse — error rate ${fmtDelta(s.trend.errorRateDeltaPct)}, p95 ${fmtDelta(s.trend.p95DeltaPct)} vs earlier half of the range.`,
    });
  }

  const highestError = [...serviceSummaries].sort(
    (a, b) => b.errorRatePct - a.errorRatePct
  )[0];
  if (highestError && highestError.errorRatePct > 0) {
    insights.push({
      type: "highest_error_rate",
      severity: highestError.errorRatePct >= 1 ? "high" : "medium",
      service: highestError.service,
      message: `${highestError.service} has the highest error rate at ${highestError.errorRatePct}% — worth a look before standup.`,
    });
  }

  const costliest = [...serviceSummaries].sort((a, b) => b.costUsd - a.costUsd)[0];
  if (costliest) {
    insights.push({
      type: "highest_cost",
      severity: "info",
      service: costliest.service,
      message: `${costliest.service} is the costliest service in range ($${costliest.costUsd.toFixed(2)}).`,
    });
  }

  return insights;
}

function fmtDelta(n) {
  if (n == null || Number.isNaN(n)) return "n/a";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}%`;
}

function avg(nums) {
  if (!nums.length) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function loadDataset() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error("Expected service-usage.json to be an array");
  }
  return cleanRecords(raw);
}

function buildDashboard({ service, from, to, q } = {}) {
  const { records, issues } = loadDataset();
  const filtered = filterRecords(records, { service, from, to, q });
  const kpis = summarize(filtered);
  const services = byService(filtered);
  const insights = findInsights(services);
  const allServices = [
    ...new Set(records.map((r) => r.service)),
  ].sort();
  const dateBounds = {
    min: records[0]?.date || null,
    max: records[records.length - 1]?.date || null,
  };

  return {
    meta: {
      rawRowCount: records.length + issues.duplicatesRemoved,
      cleanedRowCount: records.length,
      filteredRowCount: filtered.length,
      issues,
      dateBounds,
      services: allServices,
      filters: {
        service: service || "all",
        from: from || dateBounds.min,
        to: to || dateBounds.max,
        q: q || "",
      },
    },
    kpis,
    services,
    insights,
    recent: filtered.slice(-40).reverse(),
  };
}

module.exports = {
  normalizeServiceName,
  resolveService,
  cleanRecords,
  filterRecords,
  summarize,
  byService,
  detectWorsening,
  findInsights,
  loadDataset,
  buildDashboard,
};
