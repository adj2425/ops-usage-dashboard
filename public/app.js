(() => {
  const els = {
    service: document.getElementById("service"),
    from: document.getElementById("from"),
    to: document.getElementById("to"),
    q: document.getElementById("q"),
    reset: document.getElementById("reset"),
    kpis: document.getElementById("kpis"),
    insights: document.getElementById("insights"),
    body: document.getElementById("services-body"),
    issues: document.getElementById("issues-summary"),
    range: document.getElementById("range-label"),
    status: document.getElementById("status"),
    spark: document.getElementById("spark"),
    sparkTitle: document.getElementById("spark-title"),
    sparkMeta: document.getElementById("spark-meta"),
    canvas: document.getElementById("spark-canvas"),
  };

  let state = {
    services: [],
    selectedService: null,
    debounce: null,
  };

  function fmtNum(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return new Intl.NumberFormat("en-US").format(n);
  }

  function fmtPct(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return `${n.toFixed(3)}%`;
  }

  function fmtMoney(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return `$${n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function fmtMs(n) {
    if (n == null || Number.isNaN(n)) return "—";
    return `${Math.round(n)} ms`;
  }

  async function fetchDashboard() {
    const params = new URLSearchParams();
    const service = els.service.value || "all";
    const from = els.from.value;
    const to = els.to.value;
    const q = els.q.value.trim();

    if (service) params.set("service", service);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (q) params.set("q", q);

    els.status.textContent = "Loading…";
    const res = await fetch(`/api/dashboard?${params.toString()}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Request failed (${res.status})`);
    }
    return res.json();
  }

  function fillServiceOptions(services, selected) {
    const current = selected || els.service.value || "all";
    els.service.innerHTML = "";
    const all = document.createElement("option");
    all.value = "all";
    all.textContent = "All services";
    els.service.appendChild(all);
    for (const name of services) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      els.service.appendChild(opt);
    }
    els.service.value = services.includes(current) || current === "all" ? current : "all";
  }

  function renderKpis(kpis) {
    const cards = [
      {
        label: "Error rate",
        value: fmtPct(kpis.errorRatePct),
        hint: `${fmtNum(kpis.totalErrors)} errors / ${fmtNum(kpis.totalRequests)} requests — primary health signal`,
      },
      {
        label: "Spend in range",
        value: fmtMoney(kpis.totalCostUsd),
        hint: `Across ${kpis.serviceCount} services · ${kpis.dayCount} days — budget pulse`,
      },
      {
        label: "Avg p95 latency",
        value: fmtMs(kpis.avgP95Ms),
        hint: "Null latency samples excluded from the average",
      },
    ];

    els.kpis.innerHTML = cards
      .map(
        (c) => `
      <article class="kpi">
        <p class="label">${c.label}</p>
        <p class="value">${c.value}</p>
        <p class="hint">${c.hint}</p>
      </article>`
      )
      .join("");
  }

  function renderInsights(insights) {
    if (!insights.length) {
      els.insights.innerHTML =
        '<li><span class="badge info">info</span><div>Nothing alarming in this filter — keep an eye on cost and error rate anyway.</div></li>';
      return;
    }
    els.insights.innerHTML = insights
      .map(
        (i) => `
      <li>
        <span class="badge ${i.severity}">${i.severity}</span>
        <div>${escapeHtml(i.message)}</div>
      </li>`
      )
      .join("");
  }

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function renderServices(services) {
    state.services = services;
    if (!services.length) {
      els.body.innerHTML =
        '<tr><td colspan="7">No rows match these filters.</td></tr>';
      els.spark.hidden = true;
      return;
    }

    els.body.innerHTML = services
      .map((s) => {
        const active = state.selectedService === s.service ? "active" : "";
        return `
        <tr data-service="${escapeHtml(s.service)}" class="${active}">
          <td><strong>${escapeHtml(s.service)}</strong></td>
          <td><span class="badge ${s.trend.status}">${escapeHtml(s.trend.label)}</span></td>
          <td class="mono">${fmtPct(s.errorRatePct)}</td>
          <td class="mono">${fmtNum(s.requests)}</td>
          <td class="mono">${fmtNum(s.errors)}</td>
          <td class="mono">${fmtMs(s.avgP95Ms)}</td>
          <td class="mono">${fmtMoney(s.costUsd)}</td>
        </tr>`;
      })
      .join("");

    if (state.selectedService) {
      const still = services.find((s) => s.service === state.selectedService);
      if (still) drawSpark(still);
      else {
        state.selectedService = null;
        els.spark.hidden = true;
      }
    }
  }

  function drawSpark(service) {
    const series = service.series || [];
    els.spark.hidden = false;
    els.sparkTitle.textContent = `${service.service} · daily error rate`;
    els.sparkMeta.textContent = `${series.length} days · trend ${service.trend.label.toLowerCase()} (${service.trend.score})`;

    const canvas = els.canvas;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 900;
    const cssH = 160;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (series.length < 2) {
      ctx.fillStyle = "#93a59a";
      ctx.font = "13px IBM Plex Sans";
      ctx.fillText("Not enough points to chart.", 16, 28);
      return;
    }

    const values = series.map((d) => d.errorRatePct);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = { t: 18, r: 16, b: 28, l: 16 };
    const w = cssW - pad.l - pad.r;
    const h = cssH - pad.t - pad.b;
    const span = max - min || 1;

    ctx.strokeStyle = "#2d3d34";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + h);
    ctx.lineTo(pad.l + w, pad.t + h);
    ctx.stroke();

    ctx.strokeStyle = "#3dd68c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    series.forEach((d, i) => {
      const x = pad.l + (i / (series.length - 1)) * w;
      const y = pad.t + h - ((d.errorRatePct - min) / span) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = "#93a59a";
    ctx.font = "11px IBM Plex Mono";
    ctx.fillText(series[0].date, pad.l, cssH - 8);
    const endLabel = series[series.length - 1].date;
    const endW = ctx.measureText(endLabel).width;
    ctx.fillText(endLabel, pad.l + w - endW, cssH - 8);
    ctx.fillText(`${max.toFixed(2)}%`, pad.l + 4, pad.t + 10);
  }

  function renderIssues(meta) {
    const i = meta.issues || {};
    els.issues.textContent = `Cleaned ${meta.cleanedRowCount} rows (from ${meta.rawRowCount}). Removed ${i.duplicatesRemoved} duplicate(s); normalized ${i.casingNormalized} service name(s); remapped ${i.remappedServices} mislabeled row(s); excluded ${i.nullP95} null p95 and ${i.negativeCost} negative cost value(s) from aggregates.`;
    const f = meta.filters || {};
    els.range.textContent = `${f.from || "—"} → ${f.to || "—"}`;
  }

  async function refresh() {
    try {
      const data = await fetchDashboard();
      fillServiceOptions(data.meta.services, data.meta.filters.service);

      if (!els.from.value && data.meta.dateBounds.min) {
        els.from.value = data.meta.dateBounds.min;
        els.from.min = data.meta.dateBounds.min;
        els.from.max = data.meta.dateBounds.max;
      }
      if (!els.to.value && data.meta.dateBounds.max) {
        els.to.value = data.meta.dateBounds.max;
        els.to.min = data.meta.dateBounds.min;
        els.to.max = data.meta.dateBounds.max;
      }

      renderKpis(data.kpis);
      renderInsights(data.insights);
      renderServices(data.services);
      renderIssues(data.meta);
      els.status.textContent = `${data.meta.filteredRowCount} rows · updated ${new Date().toLocaleTimeString()}`;
    } catch (err) {
      els.status.textContent = `Error: ${err.message}`;
      els.kpis.innerHTML = "";
      els.insights.innerHTML = "";
      els.body.innerHTML = `<tr><td colspan="7">${escapeHtml(err.message)}</td></tr>`;
    }
  }

  function scheduleRefresh() {
    clearTimeout(state.debounce);
    state.debounce = setTimeout(refresh, 180);
  }

  els.body.addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-service]");
    if (!row) return;
    const name = row.getAttribute("data-service");
    state.selectedService = name;
    const svc = state.services.find((s) => s.service === name);
    [...els.body.querySelectorAll("tr")].forEach((tr) =>
      tr.classList.toggle("active", tr === row)
    );
    if (svc) drawSpark(svc);
  });

  els.service.addEventListener("change", refresh);
  els.from.addEventListener("change", refresh);
  els.to.addEventListener("change", refresh);
  els.q.addEventListener("input", scheduleRefresh);

  els.reset.addEventListener("click", async () => {
    els.service.value = "all";
    els.q.value = "";
    state.selectedService = null;
    els.spark.hidden = true;
    // Re-fetch meta bounds via a clean dashboard call
    els.from.value = "";
    els.to.value = "";
    await refresh();
  });

  window.addEventListener("resize", () => {
    if (!state.selectedService) return;
    const svc = state.services.find((s) => s.service === state.selectedService);
    if (svc) drawSpark(svc);
  });

  refresh();
})();
