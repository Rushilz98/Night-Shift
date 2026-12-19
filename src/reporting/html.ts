import type { MorningReportData } from "./data-loader.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * Generates a standalone, zero-server, interactive HTML Morning Report
 * (`reports/morning-report.html`) — daylight lab briefing aesthetic, XSS-safe,
 * with interactive SVG Dynamic DAG, parallel timeline Gantt, Pareto scatter plot,
 * Pros/Cons & Decision Queue, Hypothesis Ledger, Matrix table, and filterable log.
 */
export function renderMorningReportHtml(data: MorningReportData): string {
  const embedded = safeJsonForScript(data);
  const title = escapeHtml(data.title);
  const runId = escapeHtml(data.stats.runId);
  const status = escapeHtml(data.stats.status);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} — ${runId}</title>
<style>
  :root {
    --bg: oklch(0.985 0.004 255);
    --surface: oklch(1 0 0);
    --surface-subtle: oklch(0.962 0.007 255);
    --ink: oklch(0.20 0.024 255);
    --ink-muted: oklch(0.43 0.022 255);
    --line: oklch(0.89 0.012 255);
    --accent: oklch(0.46 0.16 258);
    --accent-soft: oklch(0.94 0.032 258);
    --ok: oklch(0.44 0.12 155);
    --ok-soft: oklch(0.94 0.04 155);
    --warn: oklch(0.50 0.13 72);
    --warn-soft: oklch(0.95 0.045 80);
    --err: oklch(0.48 0.17 25);
    --err-soft: oklch(0.945 0.04 25);
    --slate: oklch(0.45 0.02 255);
    --slate-soft: oklch(0.935 0.01 255);
    --radius: 8px;
    --font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  }

  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: var(--font-sans); line-height: 1.5; -webkit-font-smoothing: antialiased; }
  body { font-size: 15px; }

  .container { max-width: 1220px; margin: 0 auto; padding: 28px 24px 64px; }

  header.brief-head {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end;
    gap: 16px; padding-bottom: 20px; border-bottom: 1px solid var(--line); margin-bottom: 24px;
  }
  .brief-title { margin: 0 0 6px; font-size: clamp(1.55rem, 2.8vw, 2.2rem); letter-spacing: -0.025em; line-height: 1.15; text-wrap: balance; }
  .brief-meta { margin: 0; color: var(--ink-muted); font-family: var(--font-mono); font-size: 12.5px; }

  nav.tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 22px; }
  nav.tabs button {
    font: 500 13.5px/1 var(--font-sans); color: var(--ink-muted); background: transparent;
    border: 1px solid var(--line); border-radius: 999px; padding: 9px 14px; cursor: pointer;
    transition: background-color 140ms ease-out, color 140ms ease-out, border-color 140ms ease-out;
  }
  nav.tabs button:hover { background: var(--surface-subtle); color: var(--ink); }
  nav.tabs button[aria-selected="true"] { background: var(--ink); color: var(--surface); border-color: var(--ink); }

  .kpi-strip {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
    gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: var(--radius);
    overflow: hidden; margin-bottom: 28px;
  }
  .kpi { background: var(--surface); padding: 14px 16px; }
  .kpi-label { font-size: 12px; color: var(--ink-muted); margin-bottom: 4px; }
  .kpi-val { font-size: 1.35rem; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .kpi-sub { font-size: 11.5px; color: var(--ink-muted); font-family: var(--font-mono); margin-top: 2px; }

  section.panel { margin-bottom: 30px; }
  section.panel[hidden] { display: none; }
  h2.sec-title { margin: 0 0 12px; font-size: 1.15rem; font-weight: 650; letter-spacing: -0.015em; }
  h3.sub-title { margin: 18px 0 8px; font-size: 0.96rem; font-weight: 600; }

  .surface { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px; }
  .split { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }

  .badge {
    display: inline-flex; align-items: center; gap: 5px; font-family: var(--font-mono); font-size: 11.5px;
    font-weight: 500; padding: 3px 8px; border-radius: 999px; white-space: nowrap;
  }
  .b-ok { background: var(--ok-soft); color: var(--ok); }
  .b-warn { background: var(--warn-soft); color: var(--warn); }
  .b-err { background: var(--err-soft); color: var(--err); }
  .b-slate { background: var(--slate-soft); color: var(--slate); }
  .b-accent { background: var(--accent-soft); color: var(--accent); }

  .decision-item { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; margin-bottom: 12px; }
  .decision-item h3 { margin: 6px 0 6px; font-size: 1.02rem; }
  .decision-item p { margin: 4px 0; max-width: 72ch; color: var(--ink); }
  .decision-opts { margin: 10px 0 10px 18px; padding: 0; }
  .decision-opts li { margin: 3px 0; }
  .cmd-line {
    display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px;
    padding: 8px 10px; background: var(--surface-subtle); border-radius: 6px; font-family: var(--font-mono); font-size: 12px;
  }
  .copy-btn {
    margin-left: auto; font: 500 11.5px/1 var(--font-sans); padding: 5px 10px; border-radius: 5px;
    border: 1px solid var(--line); background: var(--surface); color: var(--ink); cursor: pointer;
  }
  .copy-btn:hover { border-color: var(--accent); color: var(--accent); }

  .dag-wrap { overflow-x: auto; padding: 8px 0; }
  .dag-node { cursor: pointer; }
  .dag-node rect.box { transition: stroke-width 120ms ease-out; }
  .dag-node:hover rect.box { stroke-width: 2.2; }
  .dag-detail { margin-top: 14px; background: var(--surface-subtle); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px; }
  .dag-detail pre {
    margin: 8px 0 0; padding: 12px; background: var(--surface); border: 1px solid var(--line);
    border-radius: 6px; overflow-x: auto; font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; word-break: break-word; max-height: 280px;
  }

  .gantt-row { display: grid; grid-template-columns: 220px 1fr 70px; gap: 10px; align-items: center; margin: 7px 0; font-size: 12.5px; }
  .gantt-track { position: relative; height: 14px; background: var(--surface-subtle); border-radius: 4px; overflow: hidden; }
  .gantt-bar { position: absolute; top: 0; bottom: 0; border-radius: 4px; min-width: 4px; }
  .gantt-label { font-family: var(--font-mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .gantt-dur { font-family: var(--font-mono); color: var(--ink-muted); text-align: right; }

  .prose-list { margin: 8px 0 0 18px; padding: 0; }
  .prose-list li { margin: 5px 0; max-width: 72ch; }

  .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; }
  .controls select, .controls input {
    font: 400 13px var(--font-sans); padding: 6px 10px; border: 1px solid var(--line);
    border-radius: 6px; background: var(--surface); color: var(--ink);
  }

  .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { background: var(--surface-subtle); font-weight: 600; font-size: 12px; color: var(--ink-muted); white-space: nowrap; }
  tr:last-child td { border-bottom: none; }
  .mono { font-family: var(--font-mono); font-size: 12px; }

  .log-list { max-height: 460px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); }
  .log-row { display: grid; grid-template-columns: 165px 95px 150px 1fr; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: 12.5px; }
  .log-row:last-child { border-bottom: none; }

  .empty { color: var(--ink-muted); font-style: italic; padding: 12px 0; }
  footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 12px; color: var(--ink-muted); font-family: var(--font-mono); }

  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
  @media (max-width: 720px) {
    .gantt-row { grid-template-columns: 130px 1fr 56px; }
    .log-row { grid-template-columns: 1fr; gap: 2px; }
  }
</style>
</head>
<body>
<div class="container">
  <header class="brief-head">
    <div>
      <h1 class="brief-title">${title}</h1>
      <p class="brief-meta">run ${runId} · generated ${escapeHtml(data.generatedAt)}</p>
    </div>
    <span id="status-badge" class="badge b-accent">${status}</span>
  </header>

  <div id="kpi-strip" class="kpi-strip"></div>

  <nav class="tabs" role="tablist" aria-label="Morning report sections">
    <button role="tab" aria-selected="true" data-tab="overview">Overview &amp; Decisions</button>
    <button role="tab" aria-selected="false" data-tab="swarm">Agent Swarm DAG</button>
    <button role="tab" aria-selected="false" data-tab="matrix">Pareto &amp; Matrix</button>
    <button role="tab" aria-selected="false" data-tab="knowledge">Hypotheses &amp; Journal</button>
    <button role="tab" aria-selected="false" data-tab="logs">Event Log</button>
  </nav>

  <section id="tab-overview" class="panel">
    <h2 class="sec-title">Decisions waiting on you</h2>
    <div id="decisions-box"></div>
    <div class="split" style="margin-top:22px;">
      <div class="surface">
        <h2 class="sec-title">Verified findings</h2>
        <ul id="verified-list" class="prose-list"></ul>
      </div>
      <div class="surface">
        <h2 class="sec-title">Open uncertainties &amp; limits</h2>
        <ul id="uncertain-list" class="prose-list"></ul>
      </div>
    </div>
    <div id="rejected-wrap" class="surface" style="margin-top:16px;">
      <h2 class="sec-title">Rejected / inconclusive directions (avoid repeating)</h2>
      <ul id="rejected-list" class="prose-list"></ul>
    </div>
  </section>

  <section id="tab-swarm" class="panel" hidden>
    <div id="swarm-box"></div>
  </section>

  <section id="tab-matrix" class="panel" hidden>
    <div class="surface" style="margin-bottom:18px;">
      <h2 class="sec-title">Multi-objective Pareto frontier</h2>
      <div id="pareto-controls" class="controls"></div>
      <div id="pareto-svg-wrap" class="dag-wrap"></div>
    </div>
    <h2 class="sec-title">Research evolution matrix</h2>
    <div id="matrix-table-wrap" class="table-wrap"></div>
  </section>

  <section id="tab-knowledge" class="panel" hidden>
    <div class="split">
      <div class="surface">
        <h2 class="sec-title">Hypothesis graph ledger</h2>
        <div id="hypo-box"></div>
      </div>
      <div class="surface">
        <h2 class="sec-title">Research journal</h2>
        <div id="journal-box"></div>
      </div>
    </div>
  </section>

  <section id="tab-logs" class="panel" hidden>
    <div class="controls">
      <label class="mono" for="log-filter">Severity</label>
      <select id="log-filter">
        <option value="all">all</option>
        <option value="milestone">milestone</option>
        <option value="decision">decision</option>
        <option value="error">error</option>
        <option value="warn">warn</option>
        <option value="info">info</option>
      </select>
      <input id="log-search" type="search" placeholder="Filter events..." />
    </div>
    <div id="log-list" class="log-list"></div>
  </section>

  <footer>Standalone offline briefing · rendered from persistent local evidence · source: ${escapeHtml(data.sourceDir)}</footer>
</div>

<script id="report-data" type="application/json">${embedded}</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById("report-data").textContent);

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  };

  const statusTone = (status) => {
    if (["succeeded", "verified", "completed", "supported", "approved"].includes(status)) return "b-ok";
    if (["failed", "blocked_policy", "rejected", "rejected_tamper", "timed_out", "error"].includes(status)) return "b-err";
    if (["partial", "paused_decision", "pending", "decision", "warn", "inconclusive"].includes(status)) return "b-warn";
    if (["revoked", "skipped_upstream_failed", "stopped"].includes(status)) return "b-slate";
    return "b-accent";
  };

  const colorHex = (status) => {
    if (["succeeded", "verified", "completed", "supported"].includes(status)) return "#1f7a4c";
    if (["failed", "blocked_policy", "rejected", "timed_out"].includes(status)) return "#b42318";
    if (["partial", "paused_decision", "warn", "pending", "decision"].includes(status)) return "#b54708";
    if (["revoked", "skipped_upstream_failed"].includes(status)) return "#667085";
    return "#2f54eb";
  };

  const statusBadge = document.getElementById("status-badge");
  statusBadge.className = "badge " + statusTone(DATA.stats.status);

  // Tabs
  const tabs = document.querySelectorAll('nav.tabs button[role="tab"]');
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabs.forEach((b) => {
        const active = b === btn;
        b.setAttribute("aria-selected", String(active));
        document.getElementById("tab-" + b.dataset.tab).hidden = !active;
      });
    });
  });

  // KPI strip
  const s = DATA.stats;
  const kpis = [
    ["Status", s.status, s.durationMinutes + " min elapsed"],
    ["Dynamic agents", String(s.totalAgentsSpawned), s.agentsSucceeded + " ok · " + s.agentsFailed + " fail · " + s.agentsRevoked + " revoked"],
    ["Iterations", String(s.matrixIterations), (DATA.pareto ? DATA.pareto.frontier.length : 0) + " Pareto optimal"],
    ["Pending decisions", String(s.pendingDecisions), s.journalEntries + " journal entries"],
    ["Tokens used", s.totalTokensUsed.toLocaleString(), s.totalTokensSaved.toLocaleString() + " saved"],
  ];
  const kpiStrip = document.getElementById("kpi-strip");
  kpis.forEach(([label, val, sub]) => {
    kpiStrip.appendChild(el("div", { class: "kpi" }, [
      el("div", { class: "kpi-label", text: label }),
      el("div", { class: "kpi-val", text: val }),
      el("div", { class: "kpi-sub", text: sub }),
    ]));
  });

  // Decisions
  const decBox = document.getElementById("decisions-box");
  if (!DATA.decisions.length) {
    decBox.appendChild(el("div", { class: "surface empty", text: "No decision requests recorded." }));
  } else {
    DATA.decisions.forEach((dec) => {
      const cmd = "npm run hypo -- approve " + dec.id + ' --note "Approved direction"';
      const opts = el("ol", { class: "decision-opts" }, dec.options.map((o) => el("li", { text: o })));
      const copyBtn = el("button", {
        class: "copy-btn",
        text: "Copy command",
        onclick: async () => {
          try { await navigator.clipboard.writeText(cmd); copyBtn.textContent = "Copied"; } catch { copyBtn.textContent = "Select manually"; }
        },
      });
      decBox.appendChild(el("div", { class: "decision-item" }, [
        el("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap;" }, [
          el("span", { class: "badge " + statusTone(dec.status), text: dec.status }),
          el("span", { class: "badge b-slate", text: dec.reason }),
          el("span", { class: "mono", style: "color:var(--ink-muted)", text: dec.id }),
        ]),
        el("h3", { text: dec.title }),
        el("p", { text: dec.summary }),
        opts,
        dec.recommendation ? el("p", { style: "font-size:13.5px;color:var(--ink-muted);" }, [
          el("strong", { text: "Recommendation: " }), dec.recommendation,
        ]) : null,
        dec.status === "pending" ? el("div", { class: "cmd-line" }, [el("span", { text: cmd }), copyBtn]) : null,
      ]));
    });
  }

  // Verified vs Uncertain vs Rejected
  const fillList = (id, items, emptyText) => {
    const ul = document.getElementById(id);
    if (!items.length) { ul.appendChild(el("li", { class: "empty", text: emptyText })); return; }
    items.forEach((t) => ul.appendChild(el("li", { text: t })));
  };
  fillList("verified-list", DATA.verifiedFindings, "No verified findings recorded yet.");
  fillList("uncertain-list", DATA.openUncertainties, "No open uncertainties logged.");
  fillList("rejected-list", DATA.rejectedLessons, "No rejected or inconclusive directions yet.");

  // Swarm DAG + Parallel Gantt
  const swarmBox = document.getElementById("swarm-box");
  if (!DATA.swarmCheckpoint || !DATA.swarmCheckpoint.cycles.length) {
    swarmBox.appendChild(el("div", { class: "surface empty", text: "No dynamic swarm cycles recorded in this run directory." }));
  } else {
    const svgNs = "http://www.w3.org/2000/svg";
    const mkSvg = (tag, attrs = {}) => {
      const n = document.createElementNS(svgNs, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      return n;
    };

    DATA.swarmCheckpoint.cycles.forEach((cycle) => {
      const card = el("div", { class: "surface", style: "margin-bottom:18px;" });
      card.appendChild(el("h2", { class: "sec-title", text: "Cycle " + cycle.cycle + " — " + cycle.plan.agents.length + " dynamic specialists" }));
      card.appendChild(el("p", { style: "margin:0 0 12px;max-width:74ch;color:var(--ink-muted);", text: cycle.plan.reasoningSummary }));

      // Compute topological column depths
      const byId = Object.fromEntries(cycle.plan.agents.map((a) => [a.id, a]));
      const depthMemo = {};
      const getDepth = (id) => {
        if (depthMemo[id] !== undefined) return depthMemo[id];
        const a = byId[id];
        if (!a || !a.dependsOn.length) { depthMemo[id] = 0; return 0; }
        depthMemo[id] = 1 + Math.max(...a.dependsOn.map(getDepth));
        return depthMemo[id];
      };
      const cols = {};
      let maxCol = 0;
      cycle.plan.agents.forEach((a) => {
        const d = getDepth(a.id);
        maxCol = Math.max(maxCol, d);
        (cols[d] ||= []).push(a);
      });
      const maxRows = Math.max(...Object.values(cols).map((arr) => arr.length));
      const boxW = 240, boxH = 74, gapX = 76, gapY = 22, pad = 20;
      const svgW = (maxCol + 1) * boxW + maxCol * gapX + pad * 2;
      const svgH = Math.max(150, maxRows * boxH + (maxRows - 1) * gapY + pad * 2);

      const pos = {};
      Object.entries(cols).forEach(([dStr, list]) => {
        const d = Number(dStr);
        const colH = list.length * boxH + (list.length - 1) * gapY;
        const startY = (svgH - colH) / 2;
        list.forEach((agent, idx) => {
          pos[agent.id] = { x: pad + d * (boxW + gapX), y: startY + idx * (boxH + gapY) };
        });
      });

      const svg = mkSvg("svg", { viewBox: "0 0 " + svgW + " " + svgH, width: Math.min(svgW, 1140), height: svgH, role: "img", "aria-label": "Cycle " + cycle.cycle + " agent dependency graph" });
      const defs = mkSvg("defs");
      const marker = mkSvg("marker", { id: "arrow-" + cycle.cycle, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
      marker.appendChild(mkSvg("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#667085" }));
      defs.appendChild(marker);
      svg.appendChild(defs);

      // Edges
      cycle.plan.agents.forEach((agent) => {
        const to = pos[agent.id];
        agent.dependsOn.forEach((depId) => {
          const from = pos[depId];
          if (!from || !to) return;
          const x1 = from.x + boxW, y1 = from.y + boxH / 2;
          const x2 = to.x, y2 = to.y + boxH / 2;
          const cx = (x1 + x2) / 2;
          svg.appendChild(mkSvg("path", {
            d: "M " + x1 + " " + y1 + " C " + cx + " " + y1 + ", " + cx + " " + y2 + ", " + x2 + " " + y2,
            fill: "none", stroke: "#8d96a5", "stroke-width": 1.6, "marker-end": "url(#arrow-" + cycle.cycle + ")",
          }));
        });
      });

      const detail = el("div", { class: "dag-detail" }, [el("span", { class: "empty", text: "Click any agent node above to inspect its auto-authored prompt, stop condition, findings, and token usage." })]);
      const renderDetail = (agent) => {
        const res = cycle.agentResults[agent.id];
        detail.innerHTML = "";
        detail.appendChild(el("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap;" }, [
          el("span", { class: "badge " + statusTone(cycle.agentStatuses[agent.id]), text: cycle.agentStatuses[agent.id] || "pending" }),
          el("span", { class: "badge b-accent", text: agent.backend + "/" + agent.mode }),
          el("strong", { text: agent.role }),
          el("span", { class: "mono", style: "color:var(--ink-muted)", text: agent.id }),
        ]));
        if (res) {
          detail.appendChild(el("p", { style: "margin:10px 0 6px;", text: res.summary }));
          detail.appendChild(el("p", { class: "mono", style: "margin:0;color:var(--ink-muted);", text: "duration=" + Math.round(res.durationMs) + "ms · tokens=" + res.tokensUsed.toLocaleString() + " · saved=" + res.tokensSaved.toLocaleString() + " · confidence=" + res.confidence }));
          if (res.keyFindings.length) {
            detail.appendChild(el("h3", { class: "sub-title", text: "Key findings" }));
            detail.appendChild(el("ul", { class: "prose-list" }, res.keyFindings.map((f) => el("li", { text: f }))));
          }
          if (res.uncertainties.length) {
            detail.appendChild(el("h3", { class: "sub-title", text: "Uncertainties" }));
            detail.appendChild(el("ul", { class: "prose-list" }, res.uncertainties.map((u) => el("li", { text: u }))));
          }
        }
        detail.appendChild(el("h3", { class: "sub-title", text: "Auto-authored prompt" }));
        detail.appendChild(el("pre", { text: agent.taskPrompt }));
        if (agent.stopCondition) {
          detail.appendChild(el("p", { style: "font-size:12.5px;color:var(--ink-muted);margin:8px 0 0;" }, [el("strong", { text: "Stop condition: " }), agent.stopCondition]));
        }
      };

      // Nodes
      cycle.plan.agents.forEach((agent) => {
        const p = pos[agent.id];
        const status = cycle.agentStatuses[agent.id] || "pending";
        const stroke = colorHex(status);
        const g = mkSvg("g", { class: "dag-node", tabindex: 0, role: "button" });
        g.appendChild(mkSvg("rect", { class: "box", x: p.x, y: p.y, width: boxW, height: boxH, rx: 8, fill: "#ffffff", stroke, "stroke-width": 1.5 }));
        const t1 = mkSvg("text", { x: p.x + 12, y: p.y + 23, "font-size": 12.5, "font-weight": 600, fill: "#182230" });
        t1.textContent = agent.role.length > 31 ? agent.role.slice(0, 30) + "…" : agent.role;
        const t2 = mkSvg("text", { x: p.x + 12, y: p.y + 43, "font-size": 11, fill: "#475467", "font-family": "ui-monospace, monospace" });
        t2.textContent = agent.backend + " · " + agent.mode;
        const t3 = mkSvg("text", { x: p.x + 12, y: p.y + 60, "font-size": 11, fill: stroke, "font-family": "ui-monospace, monospace" });
        const dur = cycle.agentResults[agent.id] ? Math.round(cycle.agentResults[agent.id].durationMs / 1000) + "s" : "";
        t3.textContent = status + (dur ? " · " + dur : "");
        g.appendChild(t1); g.appendChild(t2); g.appendChild(t3);
        g.addEventListener("click", () => renderDetail(agent));
        g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); renderDetail(agent); } });
        svg.appendChild(g);
      });

      card.appendChild(el("div", { class: "dag-wrap" }, [svg]));
      card.appendChild(detail);

      // Parallel execution Gantt
      const timed = cycle.plan.agents
        .map((a) => ({ a, r: cycle.agentResults[a.id] }))
        .filter((x) => x.r && x.r.durationMs > 0);
      if (timed.length) {
        const minT = Math.min(...timed.map((x) => Date.parse(x.r.startedAt)));
        const maxT = Math.max(...timed.map((x) => Date.parse(x.r.finishedAt)));
        const span = Math.max(1, maxT - minT);
        card.appendChild(el("h3", { class: "sub-title", text: "Parallel execution timeline" }));
        timed.forEach(({ a, r }) => {
          const left = ((Date.parse(r.startedAt) - minT) / span) * 100;
          const width = Math.max(1.5, ((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / span) * 100);
          card.appendChild(el("div", { class: "gantt-row" }, [
            el("span", { class: "gantt-label", text: a.id }),
            el("div", { class: "gantt-track" }, [
              el("div", { class: "gantt-bar", style: "left:" + left + "%;width:" + width + "%;background:" + colorHex(r.status) + ";" }),
            ]),
            el("span", { class: "gantt-dur", text: (r.durationMs / 1000).toFixed(1) + "s" }),
          ]));
        });
      }

      if (cycle.reflection) {
        const r = cycle.reflection;
        card.appendChild(el("h3", { class: "sub-title", text: "Post-cycle review (" + r.action + ")" }));
        card.appendChild(el("p", { style: "margin:0 0 8px;max-width:74ch;", text: r.summary }));
        if (r.revokeAgentIds && r.revokeAgentIds.length) {
          card.appendChild(el("p", { class: "mono", style: "color:var(--slate);margin:0 0 8px;", text: "Revoked: " + r.revokeAgentIds.join(", ") }));
        }
        const pc = el("div", { class: "split" });
        const pcBox = (label, list) => el("div", {}, [
          el("strong", { style: "font-size:12.5px;", text: label }),
          list.length ? el("ul", { class: "prose-list" }, list.map((i) => el("li", { text: i }))) : el("p", { class: "empty", text: "None" }),
        ]);
        pc.appendChild(pcBox("Pros", r.prosAndCons.pros || []));
        pc.appendChild(pcBox("Cons", r.prosAndCons.cons || []));
        pc.appendChild(pcBox("Risks", r.prosAndCons.risks || []));
        card.appendChild(pc);
      }

      swarmBox.appendChild(card);
    });
  }

  // Pareto & Matrix
  const paretoWrap = document.getElementById("pareto-svg-wrap");
  const matrixWrap = document.getElementById("matrix-table-wrap");
  if (!DATA.matrixRows.length) {
    paretoWrap.appendChild(el("div", { class: "empty", text: "No experiment matrix rows yet — plug in a real ML benchmark in Phase 5 to plot the Pareto frontier." }));
    matrixWrap.appendChild(el("div", { class: "empty", style: "padding:16px;", text: "Matrix is empty." }));
  } else {
    const readVal = (metrics, key) => {
      const [b, l] = key.split(".");
      return metrics && metrics[b] && typeof metrics[b][l] === "number" ? metrics[b][l] : undefined;
    };
    const objList = DATA.paretoObjectives;
    if (objList.length >= 2) {
      const xObj = objList[0], yObj = objList[1];
      const pts = DATA.matrixRows
        .map((row) => ({ row, x: readVal(row.metrics, xObj.key), y: readVal(row.metrics, yObj.key) }))
        .filter((p) => p.x !== undefined && p.y !== undefined);
      const frontierIds = new Set((DATA.pareto ? DATA.pareto.frontier : []).map((r) => r.iterationId));
      const W = 680, H = 300, P = 50;
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
      const sx = (v) => P + ((v - xMin) / (xMax - xMin || 1)) * (W - P * 2);
      const sy = (v) => H - P - ((v - yMin) / (yMax - yMin || 1)) * (H - P * 2);
      const svgNs = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNs, "svg");
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      svg.setAttribute("width", String(W));
      svg.setAttribute("height", String(H));
      const add = (t, a, txt) => { const n = document.createElementNS(svgNs, t); Object.entries(a).forEach(([k, v]) => n.setAttribute(k, String(v))); if (txt) n.textContent = txt; svg.appendChild(n); };
      add("line", { x1: P, y1: H - P, x2: W - P, y2: H - P, stroke: "#cbd5e1" });
      add("line", { x1: P, y1: P, x2: P, y2: H - P, stroke: "#cbd5e1" });
      add("text", { x: W / 2, y: H - 12, "text-anchor": "middle", "font-size": 12, fill: "#475467" }, xObj.label + " (" + xObj.direction + ")");
      add("text", { x: 16, y: H / 2, "text-anchor": "middle", "font-size": 12, fill: "#475467", transform: "rotate(-90 16 " + (H / 2) + ")" }, yObj.label + " (" + yObj.direction + ")");

      const fPts = pts.filter((p) => frontierIds.has(p.row.iterationId)).sort((a, b) => a.x - b.x);
      if (fPts.length >= 2) {
        add("polyline", { fill: "none", stroke: "#2f54eb", "stroke-width": 1.8, "stroke-dasharray": "4 3", points: fPts.map((p) => sx(p.x) + "," + sy(p.y)).join(" ") });
      }
      pts.forEach((p) => {
        const onFront = frontierIds.has(p.row.iterationId);
        add("circle", { cx: sx(p.x), cy: sy(p.y), r: onFront ? 7 : 5, fill: onFront ? "#2f54eb" : "#94a3b8", stroke: "#fff", "stroke-width": 1.5 });
        add("text", { x: sx(p.x) + 10, y: sy(p.y) + 4, "font-size": 11, fill: "#182230", "font-family": "ui-monospace, monospace" }, p.row.label);
      });
      paretoWrap.appendChild(svg);
    }

    const frontierIds = new Set((DATA.pareto ? DATA.pareto.frontier : []).map((r) => r.iterationId));
    const thead = el("thead", {}, [el("tr", {}, [
      "Iteration", "Label", "Frontier", "Status", "Seed", "Hardware", ...objList.map((o) => o.label),
    ].map((h) => el("th", { text: h })))]);
    const tbody = el("tbody", {}, DATA.matrixRows.map((row) => el("tr", {}, [
      el("td", { class: "mono", text: row.iterationId }),
      el("td", { text: row.label }),
      el("td", {}, [el("span", { class: "badge " + (frontierIds.has(row.iterationId) ? "b-accent" : "b-slate"), text: frontierIds.has(row.iterationId) ? "Pareto" : "dominated" })]),
      el("td", {}, [el("span", { class: "badge " + statusTone(row.verificationStatus), text: row.verificationStatus })]),
      el("td", { class: "mono", text: String(row.seed) }),
      el("td", { text: row.hardware.device }),
      ...objList.map((o) => {
        const v = readVal(row.metrics, o.key);
        return el("td", { class: "mono", text: v === undefined ? "—" : String(Number(v.toFixed(4))) });
      }),
    ])));
    matrixWrap.appendChild(el("table", {}, [thead, tbody]));
  }

  // Hypothesis Graph Ledger & Journal
  const hypoBox = document.getElementById("hypo-box");
  if (!DATA.hypothesisGraph.nodes.length) {
    hypoBox.appendChild(el("p", { class: "empty", text: "No hypothesis nodes recorded yet." }));
  } else {
    DATA.hypothesisGraph.nodes.forEach((n) => {
      hypoBox.appendChild(el("div", { style: "padding:10px 0;border-bottom:1px solid var(--line);" }, [
        el("div", { style: "display:flex;gap:6px;align-items:center;flex-wrap:wrap;" }, [
          el("span", { class: "badge " + statusTone(n.verdict), text: n.verdict }),
          el("span", { class: "badge b-slate", text: n.kind }),
          el("strong", { text: n.title }),
        ]),
        el("p", { style: "margin:4px 0 0;font-size:13.5px;color:var(--ink-muted);", text: n.summary }),
      ]));
    });
  }

  const journalBox = document.getElementById("journal-box");
  if (!DATA.journal.length) {
    journalBox.appendChild(el("p", { class: "empty", text: "No journal entries recorded yet." }));
  } else {
    DATA.journal.forEach((j) => {
      journalBox.appendChild(el("div", { style: "padding:10px 0;border-bottom:1px solid var(--line);" }, [
        el("div", { style: "display:flex;gap:6px;align-items:center;flex-wrap:wrap;" }, [
          el("span", { class: "badge " + statusTone(j.outcome), text: j.outcome }),
          el("span", { class: "mono", style: "color:var(--ink-muted);", text: j.id }),
        ]),
        el("div", { style: "font-weight:600;margin-top:4px;", text: j.question }),
        el("p", { style: "margin:4px 0 0;font-size:13.5px;color:var(--ink-muted);", text: j.interpretation }),
      ]));
    });
  }

  // Event Log filter
  const logList = document.getElementById("log-list");
  const logFilter = document.getElementById("log-filter");
  const logSearch = document.getElementById("log-search");
  const renderLogs = () => {
    const sev = logFilter.value;
    const q = logSearch.value.trim().toLowerCase();
    const filtered = DATA.events.filter((e) =>
      (sev === "all" || e.severity === sev) &&
      (!q || (e.event + " " + e.message + " " + e.agent + " " + e.phase).toLowerCase().includes(q))
    );
    logList.innerHTML = "";
    if (!filtered.length) {
      logList.appendChild(el("div", { class: "empty", style: "padding:14px;", text: "No matching events." }));
      return;
    }
    filtered.forEach((e) => {
      logList.appendChild(el("div", { class: "log-row" }, [
        el("span", { class: "mono", style: "color:var(--ink-muted);", text: e.timestamp.replace("T", " ").slice(0, 19) }),
        el("span", {}, [el("span", { class: "badge " + statusTone(e.severity), text: e.severity })]),
        el("span", { class: "mono", text: e.agent }),
        el("span", { text: e.event + ": " + e.message }),
      ]));
    });
  };
  logFilter.addEventListener("change", renderLogs);
  logSearch.addEventListener("input", renderLogs);
  renderLogs();
})();
</script>
</body>
</html>
`;
}
