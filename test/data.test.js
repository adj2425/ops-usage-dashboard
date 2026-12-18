const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  cleanRecords,
  filterRecords,
  summarize,
  detectWorsening,
  buildDashboard,
  normalizeServiceName,
} = require("../server/data");

describe("normalizeServiceName", () => {
  it("lowercases and trims", () => {
    assert.equal(normalizeServiceName("  Payments-API "), "payments-api");
  });
});

describe("cleanRecords", () => {
  it("removes duplicates, nulls p95 safely, and drops negative cost from totals", () => {
    const raw = [
      {
        date: "2026-10-01",
        service: "auth-api",
        region: "ap-south-1",
        requests: 100,
        errors: 2,
        p95_ms: 80,
        cost_usd: 10,
      },
      {
        date: "2026-10-01",
        service: "auth-api",
        region: "ap-south-1",
        requests: 100,
        errors: 2,
        p95_ms: 80,
        cost_usd: 10,
      },
      {
        date: "2026-10-02",
        service: "search",
        region: "ap-southeast-1",
        requests: 50,
        errors: 1,
        p95_ms: null,
        cost_usd: -5,
      },
      {
        date: "2026-10-19",
        service: "Payments-API",
        region: "ap-south-1",
        requests: 500000,
        errors: 10,
        p95_ms: 46,
        cost_usd: 140,
      },
    ];

    const { records, issues } = cleanRecords(raw);

    assert.equal(issues.duplicatesRemoved, 1);
    assert.equal(issues.nullP95, 1);
    assert.equal(issues.negativeCost, 1);
    assert.equal(issues.remappedServices, 1);
    assert.equal(records.length, 3);

    const gateway = records.find((r) => r.service === "web-gateway");
    assert.ok(gateway);
    assert.equal(gateway._flags.remappedFrom, "Payments-API");

    const search = records.find((r) => r.service === "search");
    assert.equal(search.p95_ms, null);
    assert.equal(search.cost_usd, null);

    const totals = summarize(records);
    assert.equal(totals.totalCostUsd, 150); // 10 + 140, negative excluded
    assert.equal(totals.avgP95Ms, 63); // (80 + 46) / 2
  });
});

describe("filterRecords", () => {
  it("filters by service, date range, and search", () => {
    const rows = [
      {
        date: "2026-10-01",
        service: "auth-api",
        region: "ap-south-1",
        requests: 1,
        errors: 0,
        p95_ms: 1,
        cost_usd: 1,
      },
      {
        date: "2026-10-15",
        service: "search",
        region: "eu-west-1",
        requests: 1,
        errors: 0,
        p95_ms: 1,
        cost_usd: 1,
      },
    ];

    assert.equal(filterRecords(rows, { service: "search" }).length, 1);
    assert.equal(
      filterRecords(rows, { from: "2026-10-10", to: "2026-10-20" }).length,
      1
    );
    assert.equal(filterRecords(rows, { q: "eu-west" }).length, 1);
  });
});

describe("detectWorsening", () => {
  it("flags a clear error-rate climb", () => {
    const series = [];
    for (let i = 0; i < 10; i++) {
      series.push({
        date: `2026-10-${String(i + 1).padStart(2, "0")}`,
        errorRatePct: i < 5 ? 0.2 : 0.8,
        p95_ms: i < 5 ? 100 : 140,
      });
    }
    const trend = detectWorsening(series);
    assert.equal(trend.status, "worsening");
    assert.ok(trend.score >= 25);
  });
});

describe("buildDashboard (integration against real file)", () => {
  it("returns KPIs, services, and insights without throwing", () => {
    const dash = buildDashboard({ service: "all" });
    assert.ok(dash.kpis.totalRequests > 0);
    assert.ok(Array.isArray(dash.services));
    assert.ok(dash.services.length >= 8);
    assert.ok(Array.isArray(dash.insights));
    assert.equal(dash.meta.issues.duplicatesRemoved, 1);
    assert.ok(dash.meta.issues.nullP95 >= 1);
    assert.ok(dash.meta.issues.negativeCost >= 1);
  });

  it("respects service filter", () => {
    const dash = buildDashboard({ service: "search" });
    assert.ok(dash.services.every((s) => s.service === "search"));
    assert.equal(dash.meta.filters.service, "search");
  });
});
