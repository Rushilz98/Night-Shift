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
 * (`reports/morning-report.html`) styled after the Night-to-Dawn Comic
 * Stadium Scoreboard briefing theme — XSS-safe, offline-friendly, with
 * twinkling sky hero, sticky notes, glowing scoreboard, comic story panels,
 * interactive cycle timeline, Pareto & Matrix box score, filterable run notes,
 * success gauge, crew mascots, Agent Swarm DAG, knowledge ledger, and event log.
 */
export function renderMorningReportHtml(data: MorningReportData): string {
  const embedded = safeJsonForScript(data);
  const title = escapeHtml(data.title);
  const runId = escapeHtml(data.stats.runId);
  const status = escapeHtml(data.stats.status);
  const generatedAt = escapeHtml(data.generatedAt);
  const sourceDir = escapeHtml(data.sourceDir);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} — ${runId}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800&family=JetBrains+Mono:wght@500;700&family=Caveat:wght@600;700&family=Bangers&display=swap" rel="stylesheet" />
<style>
:root{
  --ink:#1d1a2e; --ink-2:#4a4560; --muted:#6d6883;
  --paper:#fff8ee; --card:#ffffff; --line:#1d1a2e;
  --night-1:#0a0f2c; --night-2:#1a2259; --night-3:#3b2e74;
  --dawn-1:#ff8a65; --dawn-2:#ffc46b; --sun:#ffd54a;
  --grass:#2e9e5b; --grass-soft:#dff5e7;
  --flag:#ffcf33; --flag-soft:#fff4c7;
  --red:#e8504f; --red-soft:#ffe3e1;
  --blue:#3d6df2; --blue-soft:#e3eaff;
  --purple:#7b5cff; --purple-soft:#ece6ff;
  --f-head:"Fredoka","Trebuchet MS",system-ui,sans-serif;
  --f-body:"Nunito","Segoe UI",system-ui,sans-serif;
  --f-mono:"JetBrains Mono","Cascadia Mono",Consolas,monospace;
  --f-hand:"Caveat","Segoe Print","Comic Sans MS",cursive;
  --f-pow:"Bangers","Impact",sans-serif;
  --shadow:5px 5px 0 var(--ink);
  --r:18px;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--f-body);font-size:16px;line-height:1.6;-webkit-font-smoothing:antialiased;overflow-x:hidden}
a{color:inherit}
.mono{font-family:var(--f-mono);font-size:.86em}
.wrap{max-width:1160px;margin:0 auto;padding:0 22px}
h1,h2,h3,h4{font-family:var(--f-head);line-height:1.12;margin:0}
h2{font-size:clamp(1.75rem,3.4vw,2.5rem);letter-spacing:-.01em}
h3{font-size:1.2rem}
.kicker{font-family:var(--f-mono);font-size:12.5px;letter-spacing:.12em;text-transform:uppercase;color:#c7c4ff;font-weight:700}
.lede{color:var(--ink-2);max-width:66ch;font-size:1.04rem;margin:.55rem 0 0}
section{padding:64px 0 8px}
.sec-head{display:flex;gap:18px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin-bottom:24px}
.sec-num{font-family:var(--f-pow);font-size:1.1rem;letter-spacing:.06em;background:var(--ink);color:var(--sun);padding:2px 10px;border-radius:8px;display:inline-block;margin-bottom:10px}

/* ---------- top bar ---------- */
.topbar{position:sticky;top:0;z-index:30;background:rgba(10,15,44,.9);backdrop-filter:blur(8px);color:#fff;border-bottom:2px solid #000}
.topbar .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;height:52px}
.brand{font-family:var(--f-head);font-weight:700;display:flex;align-items:center;gap:10px;white-space:nowrap}
.brand .dot{width:12px;height:12px;border-radius:50%;background:var(--sun);box-shadow:0 0 12px var(--sun)}
.nav{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}
.nav::-webkit-scrollbar{display:none}
.nav a{font-size:13.5px;font-weight:700;text-decoration:none;padding:6px 11px;border-radius:999px;color:#d9dcff;white-space:nowrap}
.nav a:hover,.nav a:focus-visible{background:rgba(255,255,255,.14);color:#fff;outline:none}

/* ---------- hero / sky ---------- */
.sky{position:relative;color:#fff;overflow:hidden;
  background:linear-gradient(180deg,var(--night-1) 0%,var(--night-2) 38%,var(--night-3) 62%,#a4527a 80%,var(--dawn-1) 92%,var(--dawn-2) 100%);
  padding:64px 0 0}
.stars{position:absolute;inset:0;pointer-events:none}
.star{position:absolute;border-radius:50%;background:#fff;animation:twinkle 3s ease-in-out infinite}
@keyframes twinkle{0%,100%{opacity:.25}50%{opacity:1}}
.moon{position:absolute;left:47%;top:36px;width:82px;height:82px;border-radius:50%;background:#fdf3c7;box-shadow:0 0 50px rgba(253,243,199,.5);animation:moonset 6s ease-in-out forwards}
.moon::after{content:"";position:absolute;width:82px;height:82px;border-radius:50%;background:var(--night-1);left:24px;top:-10px}
@keyframes moonset{from{transform:translateY(0)}to{transform:translateY(28px);opacity:.78}}
.hero-grid{position:relative;display:grid;grid-template-columns:1.25fr .9fr;gap:38px;align-items:start}
.hero h1{font-size:clamp(2.25rem,5vw,4.1rem);font-weight:700;letter-spacing:-.02em}
.hero h1 .wave{display:inline-block;animation:wave 2.4s ease-in-out 1s 2;transform-origin:70% 80%}
@keyframes wave{0%,100%{transform:rotate(0)}20%{transform:rotate(14deg)}40%{transform:rotate(-8deg)}60%{transform:rotate(12deg)}}
.hero .sub{font-size:clamp(1.06rem,1.8vw,1.3rem);color:#eef;max-width:40ch;margin:16px 0 0}
.hero .sub b{color:var(--sun)}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}
.chip{font-family:var(--f-mono);font-size:12px;font-weight:700;padding:5px 10px;border-radius:999px;border:1.5px solid rgba(255,255,255,.38);color:#f3f2ff;background:rgba(255,255,255,.08)}

.tldr{margin-top:30px;display:flex;gap:16px;align-items:flex-end}
.tldr .bot{width:116px;flex:none}
.bubble{position:relative;background:#fff;color:var(--ink);border:3px solid var(--ink);border-radius:22px;padding:16px 20px;box-shadow:var(--shadow);font-weight:600;flex:1}
.bubble::before{content:"";position:absolute;left:-16px;bottom:26px;border:12px solid transparent;border-right:16px solid var(--ink)}
.bubble::after{content:"";position:absolute;left:-9px;bottom:29px;border:9px solid transparent;border-right:12px solid #fff}
.bubble ul{margin:6px 0 0;padding-left:20px;font-size:14.8px}
.bubble li{margin:4px 0}
.bubble .tag{font-family:var(--f-mono);font-size:11px;font-weight:700;letter-spacing:.1em;color:var(--muted)}

.notes h3{font-family:var(--f-hand);font-size:2.05rem;color:#fff;margin:2px 0 10px;transform:rotate(-2deg)}
.sticky{background:var(--flag);color:var(--ink);padding:15px 17px 13px;margin:0 0 16px;box-shadow:4px 6px 0 rgba(0,0,0,.35);position:relative;border-radius:3px 3px 14px 3px}
.sticky:nth-of-type(1){transform:rotate(1.5deg)}
.sticky:nth-of-type(2){transform:rotate(-1.3deg);background:#ffd9a8}
.sticky:nth-of-type(3){transform:rotate(1deg);background:#c9f2d6}
.sticky::before{content:"";position:absolute;top:-10px;left:50%;width:72px;height:18px;margin-left:-36px;background:rgba(255,255,255,.55);transform:rotate(-3deg)}
.sticky .h{font-family:var(--f-hand);font-size:1.5rem;line-height:1.08;font-weight:700}
.sticky p{margin:5px 0 0;font-size:14px;line-height:1.42}
.sticky .why{font-size:12.5px;color:#4c4430}

.horizon{position:relative;height:112px;margin-top:34px}
.sun{position:absolute;left:50%;bottom:-70px;width:210px;height:210px;margin-left:-105px;border-radius:50%;background:radial-gradient(circle,#fff3b0 0%,var(--sun) 55%,#ffb347 100%);box-shadow:0 0 90px 30px rgba(255,213,74,.55);animation:rise 3s cubic-bezier(.2,.7,.2,1) forwards}
@keyframes rise{from{transform:translateY(105px)}to{transform:translateY(0)}}
.field{position:absolute;left:0;right:0;bottom:0;height:44px;background:repeating-linear-gradient(90deg,#2e9e5b 0 80px,#34ad64 80px 160px);border-top:3px solid #1f6e3f}
.field::after{content:"";position:absolute;left:0;right:0;top:12px;height:3px;background:repeating-linear-gradient(90deg,rgba(255,255,255,.78) 0 4px,transparent 4px 80px)}

/* ---------- generic cards / pills ---------- */
.card{background:var(--card);border:3px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);padding:22px}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:22px}
.note{font-size:14px;color:var(--ink-2)}
.empty{color:var(--muted);font-style:italic;margin:8px 0}
.pill{display:inline-block;font-family:var(--f-mono);font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;border:2px solid var(--ink);letter-spacing:.03em;white-space:nowrap}
.pill.ok{background:var(--grass-soft)} .pill.warn{background:var(--flag-soft)} .pill.bad{background:var(--red-soft)} .pill.info{background:var(--blue-soft)} .pill.you{background:var(--purple-soft)} .pill.slate{background:#eee9df}

/* ---------- scoreboard ---------- */
.board{background:#141226;border:4px solid #000;border-radius:24px;padding:24px;box-shadow:8px 8px 0 var(--ink);color:#fff;position:relative}
.board::before,.board::after{content:"";position:absolute;top:-22px;width:14px;height:22px;background:#000}
.board::before{left:18%} .board::after{right:18%}
.board-title{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:18px}
.board-title .live{font-family:var(--f-pow);font-size:1.65rem;letter-spacing:.08em;color:var(--sun)}
.board-title .q{font-family:var(--f-mono);font-size:12px;color:#b8b4d6;letter-spacing:.08em}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.tile{background:#0b0a17;border:2px solid #2d2a48;border-radius:14px;padding:14px 14px 12px}
.tile .v{font-family:var(--f-mono);font-weight:700;font-size:clamp(1.45rem,2.6vw,2.1rem);color:#ffdf6b;text-shadow:0 0 10px rgba(255,200,60,.5);line-height:1.12;font-variant-numeric:tabular-nums}
.tile .v.g{color:#7df0a6;text-shadow:0 0 10px rgba(100,240,160,.45)}
.tile .v.r{color:#ff9a8f;text-shadow:0 0 10px rgba(255,120,110,.45)}
.tile .l{font-weight:800;font-size:12.5px;letter-spacing:.06em;text-transform:uppercase;color:#d8d6f0;margin-top:4px}
.tile .s{font-size:12.2px;color:#a09cbe;margin-top:2px;line-height:1.35}

/* ---------- comic ---------- */
.strip{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.panel{background:#fff;border:3.5px solid var(--ink);border-radius:6px;box-shadow:var(--shadow);overflow:hidden;display:flex;flex-direction:column;transition:transform .2s}
.panel:nth-child(odd){transform:rotate(-.45deg)} .panel:nth-child(even){transform:rotate(.55deg)}
.panel:hover{transform:rotate(0) translateY(-4px)}
.scene{position:relative;height:218px;border-bottom:3.5px solid var(--ink);display:flex;align-items:flex-end;justify-content:center;overflow:hidden}
.scene .t{position:absolute;left:10px;top:10px;font-family:var(--f-mono);font-weight:700;font-size:12px;background:var(--ink);color:#fff;padding:3px 8px;border-radius:6px;z-index:2}
.scene .pow{position:absolute;right:12px;top:9px;font-family:var(--f-pow);font-size:1.45rem;line-height:1.2;letter-spacing:.04em;color:#fff;-webkit-text-stroke:1.4px var(--ink);text-shadow:3px 3px 0 var(--ink);transform:rotate(6deg);z-index:2}
.scene .say{position:absolute;left:12px;right:12px;top:42px;background:#fff;border:2.5px solid var(--ink);border-radius:16px;padding:7px 11px;font-weight:800;font-size:13.8px;line-height:1.3;z-index:2}
.scene .say::after{content:"";position:absolute;left:50%;bottom:-13px;margin-left:-8px;border:8px solid transparent;border-top:12px solid var(--ink)}
.scene svg.bot{width:108px;height:108px;margin-bottom:-6px}
.cap{padding:12px 14px 14px;font-size:14px;line-height:1.45;color:var(--ink-2)}
.cap b{font-family:var(--f-head);font-size:1.02rem;color:var(--ink)}
.s-night{background:linear-gradient(#1a2259,#3b2e74)} .s-mid{background:linear-gradient(#2a2a6e,#6b4c9a)}
.s-warn{background:repeating-linear-gradient(135deg,#ffe58a 0 14px,#ffd54a 14px 28px)}
.s-red{background:radial-gradient(circle,#ff9d8a,#e8504f)} .s-dawn{background:linear-gradient(#8e5aa0,#ff8a65)}
.s-sun{background:radial-gradient(circle at 50% 110%,#fff3b0,#ffc46b 60%,#ff8a65)} .s-gpu{background:repeating-linear-gradient(90deg,#163a2a 0 10px,#1c4a35 10px 20px)}
.s-blue{background:linear-gradient(#cfe0ff,#9db8ff)}

/* ---------- timeline ---------- */
.tl-wrap svg,.chart svg,.dag-wrap svg{width:100%;height:auto;display:block}
.tl-legend{display:flex;flex-wrap:wrap;gap:14px;margin:14px 0 0;font-size:13.5px;font-weight:700}
.tl-legend span{display:inline-flex;align-items:center;gap:6px}
.tl-legend i{width:16px;height:12px;border-radius:3px;border:2px solid var(--ink);display:inline-block}
.tip{position:fixed;z-index:60;pointer-events:none;max-width:320px;background:var(--ink);color:#fff;border-radius:12px;padding:10px 13px;font-size:13px;line-height:1.4;box-shadow:4px 4px 0 rgba(0,0,0,.3);opacity:0;transition:opacity .12s}
.tip b{font-family:var(--f-head);color:var(--sun)}
.tip .m{font-family:var(--f-mono);font-size:11.5px;color:#c9c5e0}
.tl-detail{margin-top:16px;min-height:62px;border:2.5px dashed var(--ink);border-radius:14px;padding:12px 16px;background:#fffdf7;font-size:14.5px}
.tl-detail .m{font-family:var(--f-mono);font-size:12px;color:var(--muted)}

/* ---------- box score / tables / buttons ---------- */
.plain{background:var(--blue-soft);border:2.5px solid var(--ink);border-radius:14px;padding:12px 15px;margin:12px 0;font-size:14.5px}
.plain b{font-family:var(--f-head)}
.bigline{display:flex;gap:14px;flex-wrap:wrap;margin:12px 0 6px}
.bigline > div{flex:1 1 120px;border:2.5px solid var(--ink);border-radius:14px;padding:10px 12px;background:#fff}
.bigline .v{font-family:var(--f-mono);font-size:1.35rem;font-weight:700;font-variant-numeric:tabular-nums}
.bigline .l{font-size:12px;color:var(--muted);font-weight:700}
.prose-list{margin:8px 0 0 18px;padding:0;font-size:14.5px}
.prose-list li{margin:5px 0;max-width:72ch}
.table-wrap{overflow-x:auto;border:2.5px solid var(--ink);border-radius:14px;background:#fff;margin-top:14px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th,td{text-align:left;padding:10px 12px;border-bottom:1.5px solid #e7e0d2;vertical-align:top}
th{background:#f7efe0;font-weight:800;font-size:12px;color:var(--ink-2);white-space:nowrap}
tr:last-child td{border-bottom:none}

/* ---------- flags / notes ---------- */
.flags{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:18px}
.flag{background:#fff;border:3px solid var(--ink);border-radius:16px;box-shadow:var(--shadow);padding:16px 18px}
.flag .top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap}
.flag .when{font-family:var(--f-mono);font-size:11.5px;font-weight:700;color:var(--muted)}
.flag h3{font-size:1.08rem;margin:2px 0 8px}
.flag dl{margin:0;font-size:14px}
.flag dt{font-weight:800;font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-top:6px}
.flag dd{margin:0;color:var(--ink-2)}
.flag-filter{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.flag-filter button,.copy-btn{font:inherit;font-weight:800;font-size:13px;padding:6px 13px;border-radius:999px;border:2.5px solid var(--ink);background:#fff;cursor:pointer;box-shadow:2px 2px 0 var(--ink)}
.flag-filter button[aria-pressed=true]{background:var(--ink);color:#fff}
.flag-filter button:focus-visible,.copy-btn:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.cmd-line{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;padding:8px 10px;background:#fff4c7;border:2px solid var(--ink);border-radius:10px;font-family:var(--f-mono);font-size:11.5px}

/* ---------- gauge / rules / crew ---------- */
.gauge-wrap{display:grid;grid-template-columns:240px 1fr;gap:22px;align-items:center}
.gauge svg{width:100%;max-width:240px;height:auto;display:block;margin:0 auto}
.rules{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.rule{background:#fff;border:3px solid var(--ink);border-radius:16px;padding:16px;box-shadow:var(--shadow)}
.rule .big{font-size:1.9rem}
.rule h3{font-size:1.05rem;margin:6px 0 4px}
.rule p{margin:0;font-size:14px;color:var(--ink-2)}
.crew{display:flex;flex-wrap:wrap;gap:14px;margin-top:10px}
.crew .m{display:flex;align-items:center;gap:10px;background:#fff;border:3px solid var(--ink);border-radius:16px;padding:8px 14px 8px 8px;box-shadow:3px 3px 0 var(--ink)}
.crew svg{width:54px;height:54px}
.crew b{font-family:var(--f-head);font-size:1.02rem;display:block}
.crew small{color:var(--muted);font-weight:700;font-size:12px}

/* ---------- DAG & logs ---------- */
.dag-wrap{overflow-x:auto;padding:8px 0}
.dag-node{cursor:pointer}
.dag-node:hover rect.box{stroke-width:3.5}
.dag-detail{margin-top:12px;background:#fffdf7;border:2.5px dashed var(--ink);border-radius:14px;padding:14px 16px}
.dag-detail pre{margin:8px 0 0;padding:12px;background:#f7efe0;border:2px solid var(--ink);border-radius:10px;overflow-x:auto;font-family:var(--f-mono);font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:260px}
.gantt-row{display:grid;grid-template-columns:200px 1fr 64px;gap:10px;align-items:center;margin:7px 0;font-size:12.5px}
.gantt-track{position:relative;height:14px;background:#f2eadb;border:1.5px solid var(--ink);border-radius:4px;overflow:hidden}
.gantt-bar{position:absolute;top:0;bottom:0;min-width:4px}
.gantt-label,.gantt-dur{font-family:var(--f-mono);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gantt-dur{text-align:right;color:var(--muted)}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}
.controls select,.controls input{font:600 13.5px var(--f-body);padding:7px 12px;border:2.5px solid var(--ink);border-radius:999px;background:#fff;color:var(--ink)}
.log-list{max-height:420px;overflow-y:auto;border:2.5px solid var(--ink);border-radius:14px;background:#fff}
.log-row{display:grid;grid-template-columns:150px 92px 155px 1fr;gap:10px;padding:8px 12px;border-bottom:1px solid #e7e0d2;font-size:12.5px;align-items:start}
.log-row:last-child{border-bottom:none}

/* ---------- footer ---------- */
footer{margin-top:72px;background:var(--ink);color:#dcdaf0;padding:42px 0 50px}
footer h2{color:#fff;font-size:2rem}
footer .cols{display:grid;grid-template-columns:1.3fr 1fr;gap:30px;margin-top:16px}
footer code,footer .mono{color:#ffdf6b}
footer ul{margin:8px 0 0;padding-left:18px}
footer li{margin:4px 0}

.reveal{opacity:0;transform:translateY(16px);transition:opacity .55s,transform .55s}
.reveal.in{opacity:1;transform:none}

@media (max-width:920px){
  .hero-grid,.grid-2,.gauge-wrap,footer .cols{grid-template-columns:1fr}
  .tiles{grid-template-columns:repeat(2,1fr)}
  .strip,.rules{grid-template-columns:1fr 1fr}
}
@media (max-width:600px){
  .strip,.rules{grid-template-columns:1fr}
  .tldr{flex-direction:column;align-items:flex-start}
  .bubble::before,.bubble::after{display:none}
  .nav{display:none}
  .gantt-row{grid-template-columns:120px 1fr 50px}
  .log-row{grid-template-columns:1fr;gap:3px}
}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation:none!important;transition:none!important}
  .reveal{opacity:1;transform:none}
}
@media print{
  .topbar,.stars,.moon{display:none}
  .reveal{opacity:1;transform:none}
  .panel,.card,.flag,.rule,.board{box-shadow:none;break-inside:avoid}
}
</style>
</head>
<body>

<header class="topbar">
  <div class="wrap">
    <div class="brand"><span class="dot"></span>Project-Hypo · Morning Report</div>
    <nav class="nav" aria-label="Sections">
      <a href="#score">Scoreboard</a>
      <a href="#comic">The night</a>
      <a href="#timeline">Timeline</a>
      <a href="#matrix">Pareto &amp; Matrix</a>
      <a href="#flags">Notes</a>
      <a href="#rules">Crew</a>
      <a href="#swarm">DAG</a>
      <a href="#logs">Log</a>
    </nav>
  </div>
</header>

<div class="sky">
  <div class="stars" id="stars" aria-hidden="true"></div>
  <div class="moon" aria-hidden="true"></div>
  <div class="wrap hero">
    <div class="hero-grid">
      <div>
        <div class="kicker" id="hero-kicker">Run <span class="mono">${runId}</span> · ${status}</div>
        <h1>Good morning! <span class="wave">☕</span></h1>
        <p class="sub" id="hero-sub">You slept. <b>Autonomous agents</b> kept working through the night.</p>
        <div class="chips" id="hero-chips"></div>

        <div class="tldr">
          <div class="bot" id="heroBot" aria-hidden="true"></div>
          <div class="bubble">
            <div class="tag">AT A GLANCE</div>
            <ul id="tldr-list"></ul>
          </div>
        </div>
      </div>

      <aside class="notes" aria-labelledby="needs-you">
        <h3 id="needs-you">✋ Needs you</h3>
        <div id="sticky-list"></div>
      </aside>
    </div>
  </div>
  <div class="horizon" aria-hidden="true"><div class="sun"></div><div class="field"></div></div>
</div>

<main>
  <section id="score" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">01</span>
          <h2>The overnight scoreboard</h2>
          <p class="lede">Every number below comes straight from <span class="mono">night-shift.log</span>, checkpoints, and persisted evidence.</p>
        </div>
      </div>
      <div class="board" role="group" aria-label="Scoreboard">
        <div class="board-title">
          <span class="live" id="board-status">${status}</span>
          <span class="q" id="board-sub">${runId}</span>
        </div>
        <div class="tiles" id="kpi-tiles"></div>
      </div>
    </div>
  </section>

  <section id="comic" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">02</span>
          <h2>Last night, in panels</h2>
          <p class="lede">Key logged milestones told in comic-strip order. Times are rendered in local time.</p>
        </div>
      </div>
      <div class="strip" id="strip"></div>
    </div>
  </section>

  <section id="timeline" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">03</span>
          <h2>The night, cycle by cycle</h2>
          <p class="lede">Each block is one planning cycle; height reflects specialist agents spawned. Tap or hover a block to inspect what happened.</p>
        </div>
      </div>
      <div class="card">
        <div class="tl-wrap" id="tlChart"></div>
        <div class="tl-legend" aria-hidden="true">
          <span><i style="background:#7dd9a0"></i>Moved forward</span>
          <span><i style="background:#ffd54a"></i>Slow / partial</span>
          <span><i style="background:#b9a4ff"></i>Raised decision</span>
          <span><i style="background:#ff9a8f"></i>Failed / stopped</span>
          <span><i style="background:repeating-linear-gradient(135deg,#ccc 0 3px,#fff 3px 6px)"></i>Pause / restart</span>
        </div>
        <div class="tl-detail" id="tlDetail" aria-live="polite"></div>
      </div>
    </div>
  </section>

  <section id="matrix" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">04</span>
          <h2>Pareto &amp; Matrix</h2>
          <p class="lede">Verified findings, open uncertainties, rejected directions, and the multi-objective experiment box score.</p>
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:22px">
        <div class="card">
          <h3>✅ Verified findings</h3>
          <ul id="verified-list" class="prose-list"></ul>
        </div>
        <div class="card">
          <h3>🔎 Open uncertainties &amp; limits</h3>
          <ul id="uncertain-list" class="prose-list"></ul>
        </div>
      </div>
      <div class="card" style="margin-bottom:22px">
        <h3>🧯 Rejected / inconclusive directions</h3>
        <ul id="rejected-list" class="prose-list"></ul>
      </div>
      <div class="card">
        <h3>Multi-objective Pareto frontier &amp; experiment matrix</h3>
        <div class="chart" id="pareto-svg-wrap" style="margin-top:12px"></div>
        <div id="matrix-table-wrap" class="table-wrap"></div>
      </div>
    </div>
  </section>

  <section id="flags" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">05</span>
          <h2>Run notes</h2>
          <p class="lede">Decisions raised, problems encountered, restarts survived, and anything waiting on you.</p>
        </div>
      </div>
      <div class="flag-filter" role="group" aria-label="Filter run notes">
        <button aria-pressed="true" data-f="all">All</button>
        <button aria-pressed="false" data-f="fixed">✅ Handled</button>
        <button aria-pressed="false" data-f="warn">⏸ Watch / Limit</button>
        <button aria-pressed="false" data-f="you">✋ Needs you</button>
      </div>
      <div class="flags" id="flagList"></div>
    </div>
  </section>

  <section id="rules" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">06</span>
          <h2>Run health &amp; crew</h2>
          <p class="lede">Completion gauge, token ledger, guardrails kept, and every specialist backend that pitched in.</p>
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:22px">
        <div class="card">
          <h3>Agent completion rate</h3>
          <div class="gauge-wrap" style="margin-top:12px">
            <div class="gauge" id="gauge" role="img" aria-label="Agent completion rate gauge"></div>
            <div id="gauge-summary"></div>
          </div>
        </div>
        <div class="card">
          <h3>Token budget snapshot</h3>
          <div class="chart" id="token-bars" style="margin-top:10px"></div>
        </div>
      </div>
      <div class="rules" id="rules-grid"></div>
      <h3 style="margin:34px 0 4px">Meet the crew</h3>
      <p class="note" style="margin:0">Grouped directly from the run checkpoint and log events:</p>
      <div class="crew" id="crew"></div>
    </div>
  </section>

  <section id="swarm" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">07</span>
          <h2>Agent Swarm DAG</h2>
          <p class="lede">Interactive per-cycle dependency graphs. Click any specialist node to inspect its prompt, stop condition, findings, and tokens.</p>
        </div>
      </div>
      <div id="swarm-box"></div>
    </div>
  </section>

  <section id="logs" class="reveal">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-num">08</span>
          <h2>Hypotheses, journal &amp; event log</h2>
          <p class="lede">Full persistent memory ledger and searchable <span class="mono">night-shift.log</span>.</p>
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:22px">
        <div class="card">
          <h3>Hypothesis graph ledger</h3>
          <div id="hypo-box"></div>
        </div>
        <div class="card">
          <h3>Research journal</h3>
          <div id="journal-box"></div>
        </div>
      </div>
      <div class="card">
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
          <span class="mono" id="log-count" style="color:var(--muted)"></span>
        </div>
        <div id="log-list" class="log-list"></div>
      </div>
    </div>
  </section>
</main>

<footer>
  <div class="wrap">
    <h2>That's the night. ☀️ Have a great day.</h2>
    <div class="cols">
      <div>
        <p>${title} · Run <span class="mono">${runId}</span> · Generated <span class="mono">${generatedAt}</span>.</p>
        <p class="note" style="color:#b8b4d6">Standalone offline report rendered from persistent local evidence inside <span class="mono">${sourceDir}</span>. Never modifies <span class="mono">night-shift.log</span>.</p>
      </div>
      <div>
        <b>Receipts &amp; artifacts</b>
        <ul>
          <li><code>morning-report.md</code>: companion Markdown summary</li>
          <li><code>runs/night-shift.log</code>: untouched audit log</li>
          <li><code>state/decisions.json</code>: human &amp; auto decisions</li>
          <li><code>state/swarm-checkpoint.json</code>: resumable cycle graph</li>
        </ul>
      </div>
    </div>
  </div>
</footer>

<div class="tip" id="tip" role="tooltip"></div>

<script id="report-data" type="application/json">${embedded}</script>
<script>
(() => {
"use strict";
const DATA = JSON.parse(document.getElementById("report-data").textContent);
const S = DATA.stats;
const NS = "http://www.w3.org/2000/svg";
const INK = "#1d1a2e";
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const fmtTok = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n || 0);
const fmtDur = (min) => min >= 60 ? Math.floor(min / 60) + "h " + Math.round(min % 60) + "m" : Math.round(min) + "m";
const fmtClock = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(11, 16);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
};
const el = (tag, attrs = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c !== null && c !== undefined) node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
};
const svgEl = (tag, attrs = {}, parent = null) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (parent) parent.appendChild(n);
  return n;
};
const pillTone = (st) => {
  if (["succeeded", "verified", "completed", "supported", "approved"].includes(st)) return "ok";
  if (["failed", "blocked_policy", "rejected", "rejected_tamper", "timed_out", "error"].includes(st)) return "bad";
  if (["partial", "paused_decision", "pending", "decision", "warn", "inconclusive"].includes(st)) return "warn";
  if (["revoked", "skipped_upstream_failed", "stopped"].includes(st)) return "slate";
  return "info";
};
const colorHex = (st) => {
  if (["succeeded", "verified", "completed", "supported"].includes(st)) return "#57c785";
  if (["failed", "blocked_policy", "rejected", "timed_out"].includes(st)) return "#ff9a8f";
  if (["partial", "paused_decision", "warn", "pending", "decision"].includes(st)) return "#ffd54a";
  if (["revoked", "skipped_upstream_failed"].includes(st)) return "#b9a4ff";
  return "#9db8ff";
};

/* ---------------- tooltip ---------------- */
const tip = $("#tip");
const showTip = (title, body, meta, ev) => {
  tip.innerHTML = "";
  tip.appendChild(el("b", { text: title }));
  if (body) { tip.appendChild(document.createElement("br")); tip.appendChild(document.createTextNode(body)); }
  if (meta) { tip.appendChild(document.createElement("br")); tip.appendChild(el("span", { class: "m", text: meta })); }
  tip.style.opacity = "1";
  moveTip(ev);
};
const moveTip = (ev) => {
  const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 10);
  const y = Math.min(ev.clientY + 14, window.innerHeight - tip.offsetHeight - 10);
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = Math.max(8, y) + "px";
};
const hideTip = () => { tip.style.opacity = "0"; };

/* ---------------- deterministic stars ---------------- */
const stars = $("#stars");
for (let i = 0; i < 64; i++) {
  const left = (i * 37 + 11) % 100;
  const top = (i * 23 + 7) % 58;
  const size = i % 5 === 0 ? 4 : 2;
  const s = el("span", { class: "star" });
  s.style.left = left + "%";
  s.style.top = top + "%";
  s.style.width = size + "px";
  s.style.height = size + "px";
  s.style.animationDelay = ((i * 0.37) % 3).toFixed(2) + "s";
  stars.appendChild(s);
}

/* ---------------- cute SVG robot mascot ---------------- */
function makeBot(mood, color, prop) {
  const svg = svgEl("svg", { class: "bot", viewBox: "0 0 120 120", "aria-hidden": "true" });
  svgEl("line", { x1: 60, y1: 14, x2: 60, y2: 28, stroke: INK, "stroke-width": 3.5 }, svg);
  svgEl("circle", { cx: 60, cy: 12, r: 6, fill: mood === "dead" ? "#999" : "#ffd54a", stroke: INK, "stroke-width": 3 }, svg);
  svgEl("rect", { x: 24, y: 28, width: 72, height: 58, rx: 16, fill: color, stroke: INK, "stroke-width": 3.5 }, svg);
  svgEl("rect", { x: 34, y: 40, width: 52, height: 40, rx: 10, fill: "#fdfcf6", stroke: INK, "stroke-width": 2.5 }, svg);
  svgEl("circle", { cx: 40, cy: 74, r: 4, fill: "#ffb3b3", opacity: ".8" }, svg);
  svgEl("circle", { cx: 80, cy: 74, r: 4, fill: "#ffb3b3", opacity: ".8" }, svg);

  if (mood === "happy") {
    svgEl("path", { d: "M44 57 q6 -8 12 0 M64 57 q6 -8 12 0", stroke: INK, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, svg);
    svgEl("path", { d: "M50 68 q10 9 20 0", stroke: INK, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, svg);
  } else if (mood === "wink") {
    svgEl("path", { d: "M44 57 q6 -8 12 0", stroke: INK, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, svg);
    svgEl("circle", { cx: 70, cy: 56, r: 5, fill: INK }, svg);
    svgEl("path", { d: "M50 68 q10 9 20 0", stroke: INK, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, svg);
  } else if (mood === "worried") {
    svgEl("circle", { cx: 50, cy: 58, r: 4.5, fill: INK }, svg);
    svgEl("circle", { cx: 70, cy: 58, r: 4.5, fill: INK }, svg);
    svgEl("path", { d: "M43 47 l12 4 M77 47 l-12 4", stroke: INK, "stroke-width": 3.5, "stroke-linecap": "round" }, svg);
    svgEl("path", { d: "M50 72 q5 -5 10 0 q5 5 10 0", stroke: INK, "stroke-width": 3.5, fill: "none", "stroke-linecap": "round" }, svg);
    svgEl("path", { d: "M86 40 q5 8 0 12 q-5 -4 0 -12z", fill: "#7cc4ff", stroke: INK, "stroke-width": 2 }, svg);
  } else if (mood === "panic") {
    svgEl("circle", { cx: 50, cy: 56, r: 8, fill: "#fff", stroke: INK, "stroke-width": 3 }, svg);
    svgEl("circle", { cx: 70, cy: 56, r: 8, fill: "#fff", stroke: INK, "stroke-width": 3 }, svg);
    svgEl("circle", { cx: 50, cy: 56, r: 2.5, fill: INK }, svg);
    svgEl("circle", { cx: 70, cy: 56, r: 2.5, fill: INK }, svg);
    svgEl("ellipse", { cx: 60, cy: 72, rx: 6, ry: 7, fill: INK }, svg);
  } else if (mood === "dead") {
    svgEl("path", { d: "M45 51 l10 10 M55 51 l-10 10 M65 51 l10 10 M75 51 l-10 10", stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }, svg);
    svgEl("path", { d: "M51 71 h18", stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }, svg);
  } else if (mood === "stern") {
    svgEl("rect", { x: 44, y: 54, width: 12, height: 5, rx: 2, fill: INK }, svg);
    svgEl("rect", { x: 64, y: 54, width: 12, height: 5, rx: 2, fill: INK }, svg);
    svgEl("path", { d: "M42 48 l14 3 M78 48 l-14 3", stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }, svg);
    svgEl("path", { d: "M50 72 q10 -6 20 0", stroke: INK, "stroke-width": 4, fill: "none", "stroke-linecap": "round" }, svg);
  } else {
    svgEl("circle", { cx: 50, cy: 56, r: 5, fill: INK }, svg);
    svgEl("circle", { cx: 70, cy: 56, r: 5, fill: INK }, svg);
    svgEl("path", { d: "M52 70 h16", stroke: INK, "stroke-width": 4, "stroke-linecap": "round" }, svg);
  }

  svgEl("rect", { x: 42, y: 86, width: 36, height: 26, rx: 8, fill: color, stroke: INK, "stroke-width": 3.5 }, svg);
  svgEl("rect", { x: 17, y: 54, width: 8, height: 18, rx: 4, fill: color, stroke: INK, "stroke-width": 3 }, svg);
  svgEl("rect", { x: 95, y: 54, width: 8, height: 18, rx: 4, fill: color, stroke: INK, "stroke-width": 3 }, svg);

  if (prop === "coffee") {
    const g = svgEl("g", { transform: "translate(86 82)" }, svg);
    svgEl("rect", { x: 0, y: 0, width: 18, height: 20, rx: 3, fill: "#fff", stroke: INK, "stroke-width": 3 }, g);
    svgEl("path", { d: "M18 5 q8 0 8 6 q0 6 -8 6", fill: "none", stroke: INK, "stroke-width": 3 }, g);
    svgEl("path", { d: "M5 -4 q3 -5 0 -9 M11 -4 q3 -5 0 -9", stroke: "#fff", "stroke-width": 2, fill: "none" }, g);
  } else if (prop === "glass") {
    const g = svgEl("g", { transform: "translate(84 78)" }, svg);
    svgEl("circle", { cx: 10, cy: 10, r: 10, fill: "#e6f4ff", stroke: INK, "stroke-width": 3.5 }, g);
    svgEl("path", { d: "M17 17 l10 10", stroke: INK, "stroke-width": 5, "stroke-linecap": "round" }, g);
  } else if (prop === "flag") {
    const g = svgEl("g", { transform: "translate(86 70)" }, svg);
    svgEl("path", { d: "M2 0 v34", stroke: INK, "stroke-width": 3 }, g);
    svgEl("path", { d: "M2 0 h18 l-5 6 l5 6 h-18z", fill: "#ffcf33", stroke: INK, "stroke-width": 2.5 }, g);
  }
  return svg;
}
$("#heroBot").appendChild(makeBot("wink", "#ffd54a", "coffee"));

/* ---------------- hero content ---------------- */
const cycles = (DATA.swarmCheckpoint && DATA.swarmCheckpoint.cycles) ? DATA.swarmCheckpoint.cycles : [];
const restarts = DATA.events.filter((e) => e.event === "swarm_resumed").length;
const startClock = fmtClock(S.startedAt);
const endClock = fmtClock(S.updatedAt);

$("#hero-sub").innerHTML = "";
$("#hero-sub").appendChild(document.createTextNode("You slept. "));
$("#hero-sub").appendChild(el("b", { text: S.totalAgentsSpawned + " agents" }));
$("#hero-sub").appendChild(document.createTextNode(" ran "));
$("#hero-sub").appendChild(el("b", { text: S.cyclesCompleted + " cycle" + (S.cyclesCompleted === 1 ? "" : "s") }));
$("#hero-sub").appendChild(document.createTextNode(" and recorded "));
$("#hero-sub").appendChild(el("b", { text: DATA.events.length + " logged events" }));
$("#hero-sub").appendChild(document.createTextNode("."));

const chips = [
  startClock && endClock ? startClock + " → " + endClock : fmtDur(S.durationMinutes),
  S.cyclesCompleted + " cycles",
  S.matrixIterations + " matrix rows",
  fmtTok(S.totalTokensUsed) + " tokens",
  "status: " + S.status,
];
chips.forEach((c) => $("#hero-chips").appendChild(el("span", { class: "chip", text: c })));

const tldrItems = [
  ["Headline:", S.agentsSucceeded + " of " + S.totalAgentsSpawned + " specialists succeeded over " + fmtDur(S.durationMinutes) + "."],
  ["Evidence:", DATA.verifiedFindings.length + " verified findings, " + DATA.openUncertainties.length + " open uncertainties, " + DATA.events.length + " audit events."],
  ["Up next:", S.pendingDecisions > 0 ? S.pendingDecisions + " decision(s) waiting on you below." : "No blocking decisions waiting on you right now."],
];
tldrItems.forEach(([b, txt]) => $("#tldr-list").appendChild(el("li", {}, [el("b", { text: b + " " }), txt])));

// Sticky notes (up to 3)
const pendingDecs = DATA.decisions.filter((d) => d.status === "pending");
const stickyBox = $("#sticky-list");
const stickies = [];
pendingDecs.slice(0, 3).forEach((d, idx) => stickies.push({
  h: (idx + 1) + ". " + d.title,
  p: d.summary.slice(0, 120),
  why: "Why you: " + (d.recommendation || d.reason),
}));
if (stickies.length < 3 && DATA.openUncertainties.length) {
  DATA.openUncertainties.slice(0, 3 - stickies.length).forEach((u) => stickies.push({
    h: (stickies.length + 1) + ". Check uncertainty",
    p: u.slice(0, 120),
    why: "Why you: logged open uncertainty to review.",
  }));
}
if (!stickies.length) {
  stickies.push({
    h: "1. All clear!",
    p: "No blocking decisions or open uncertainties were recorded in this run snapshot.",
    why: "Review the findings & receipts below whenever you're ready.",
  });
}
$("#needs-you").textContent = "✋ Needs you (" + (pendingDecs.length || stickies.length) + ")";
stickies.forEach((n) => {
  stickyBox.appendChild(el("div", { class: "sticky" }, [
    el("div", { class: "h", text: n.h }),
    el("p", { text: n.p }),
    el("p", { class: "why", text: n.why }),
  ]));
});

/* ---------------- scoreboard ---------------- */
$("#board-status").textContent = "FINAL · " + S.status.toUpperCase();
$("#board-sub").textContent = S.runId + " · " + S.cyclesCompleted + " CYCLES PLAYED";
const tiles = [
  [fmtDur(S.durationMinutes), "Runtime", startClock && endClock ? startClock + " → " + endClock : "elapsed", ""],
  [S.agentsSucceeded + " / " + S.totalAgentsSpawned, "Agents OK", S.agentsFailed + " failed · " + S.agentsSkipped + " skipped", S.agentsFailed === 0 ? "g" : "r"],
  [String(S.cyclesCompleted), "Cycles", S.agentsRevoked + " revoked · " + S.agentsBlockedPolicy + " policy", ""],
  [fmtTok(S.totalTokensUsed), "Tokens used", fmtTok(S.totalTokensSaved) + " saved", ""],
  [String(S.matrixIterations), "Matrix runs", (DATA.pareto ? DATA.pareto.frontier.length : 0) + " Pareto optimal", "g"],
  [String(DATA.verifiedFindings.length), "Verified notes", DATA.openUncertainties.length + " open limits", "g"],
  [String(restarts), "Restarts survived", "resumed cleanly from checkpoint", ""],
  [String(S.pendingDecisions), "Pending decisions", DATA.decisions.length + " total recorded", S.pendingDecisions > 0 ? "r" : "g"],
];
tiles.forEach(([v, l, sub, cls]) => {
  $("#kpi-tiles").appendChild(el("div", { class: "tile" }, [
    el("div", { class: "v" + (cls ? " " + cls : ""), text: v }),
    el("div", { class: "l", text: l }),
    el("div", { class: "s", text: sub }),
  ]));
});

/* ---------------- comic strip (up to 9 panels from real run events) ---------------- */
const panelData = [];
if (cycles.length) {
  const pushCyclePanel = (c, opts) => {
    const resList = Object.values(c.agentResults || {});
    const tStr = c.completedAt ? fmtClock(c.completedAt) : (resList[0] ? fmtClock(resList[0].startedAt) : "C" + c.cycle);
    const sayText = (opts.say || c.plan.reasoningSummary || "Working on cycle " + c.cycle).slice(0, 74);
    const capText = ((c.reflection && c.reflection.summary) || c.plan.reasoningSummary || "").slice(0, 175);
    panelData.push({ t: tStr, scene: opts.scene, mood: opts.mood, color: opts.color, prop: opts.prop, pow: opts.pow, say: sayText, head: "Cycle " + c.cycle + ".", cap: capText });
  };
  pushCyclePanel(cycles[0], { scene: "s-night", mood: "happy", color: "#7dd9a0", prop: "coffee", pow: "KICKOFF!" });
  const middle = cycles.slice(1, -1);
  const picked = middle.filter((c) => {
    const sts = Object.values(c.agentStatuses || {});
    return sts.includes("failed") || sts.includes("timed_out") || (c.reflection && c.reflection.action === "request_human_decision") || (c.reflection && c.reflection.action === "stop");
  }).slice(0, 4);
  if (picked.length < 4 && middle.length) {
    const step = Math.max(1, Math.floor(middle.length / 4));
    for (let i = 0; i < middle.length && picked.length < 4; i += step) {
      if (!picked.includes(middle[i])) picked.push(middle[i]);
    }
  }
  picked.sort((a, b) => a.cycle - b.cycle).forEach((c) => {
    const sts = Object.values(c.agentStatuses || {});
    const hasFail = sts.includes("failed") || sts.includes("timed_out");
    const hasAsk = c.reflection && c.reflection.action === "request_human_decision";
    const hasStop = c.reflection && c.reflection.action === "stop";
    pushCyclePanel(c, hasFail
      ? { scene: "s-red", mood: "panic", color: "#ff9a8f", prop: "", pow: "OUCH!" }
      : hasAsk
        ? { scene: "s-blue", mood: "worried", color: "#b9a4ff", prop: "", pow: "HUH?" }
        : hasStop
          ? { scene: "s-warn", mood: "stern", color: "#ff9a8f", prop: "flag", pow: "HOLD!" }
          : { scene: "s-dawn", mood: "happy", color: "#7dd9a0", prop: "glass", pow: "PROGRESS!" });
  });
  if (cycles.length > 1) {
    pushCyclePanel(cycles[cycles.length - 1], { scene: "s-sun", mood: "wink", color: "#ffd54a", prop: "coffee", pow: "MORNING!" });
  }
} else {
  panelData.push({ t: startClock || "NOW", scene: "s-sun", mood: "happy", color: "#ffd54a", prop: "coffee", pow: "READY!", head: "Empty snapshot.", cap: "No dynamic swarm cycles were recorded in this directory yet. Run a swarm and regenerate!" });
}
panelData.slice(0, 9).forEach((p) => {
  const scene = el("div", { class: "scene " + p.scene }, [
    el("span", { class: "t", text: p.t }),
    el("span", { class: "pow", text: p.pow }),
    el("div", { class: "say", text: p.say }),
    makeBot(p.mood, p.color, p.prop),
  ]);
  const cap = el("figcaption", { class: "cap" }, [el("b", { text: p.head + " " }), p.cap]);
  $("#strip").appendChild(el("figure", { class: "panel", style: "margin:0" }, [scene, cap]));
});

/* ---------------- timeline ---------------- */
const tlDetail = $("#tlDetail");
if (!cycles.length) {
  $("#tlChart").appendChild(el("p", { class: "empty", text: "No dynamic swarm cycles recorded yet." }));
  tlDetail.textContent = "Cycle blocks will appear here after the swarm completes its first wave.";
} else {
  const W = 1100, H = 290, L = 48, R = 20, T = 62, B = 48;
  const maxAgents = Math.max(4, ...cycles.map((c) => c.plan.agents.length));
  const base = H - B;
  const unit = (base - T) / (maxAgents + 0.8);
  const slotW = (W - L - R) / cycles.length;
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Cycle by cycle timeline" });
  const defs = svgEl("defs", {}, svg);
  const grad = svgEl("linearGradient", { id: "skyg", x1: 0, x2: 1, y1: 0, y2: 0 }, defs);
  [["0", "#1a2259"], ["0.55", "#6b4c9a"], ["0.85", "#ff8a65"], ["1", "#ffd54a"]].forEach(([o, c]) => svgEl("stop", { offset: o, "stop-color": c }, grad));
  svgEl("rect", { x: L, y: 8, width: W - L - R, height: 22, rx: 11, fill: "url(#skyg)", stroke: INK, "stroke-width": 2.5 }, svg);
  svgEl("line", { x1: L, x2: W - R, y1: base, y2: base, stroke: INK, "stroke-width": 3 }, svg);

  cycles.forEach((c, idx) => {
    const sts = Object.values(c.agentStatuses || {});
    const action = c.reflection ? c.reflection.action : "pending";
    const fill = sts.includes("failed") || sts.includes("timed_out") || action === "stop"
      ? "#ff9a8f"
      : action === "request_human_decision"
        ? "#b9a4ff"
        : sts.includes("skipped_upstream_failed")
          ? "#ffd54a"
          : "#7dd9a0";
    const h = Math.max(1, c.plan.agents.length) * unit;
    const bx = L + idx * slotW + 3;
    const bw = Math.max(8, slotW - 6);
    const r = svgEl("rect", { x: bx, y: base - h, width: bw, height: h, rx: 5, fill, stroke: INK, "stroke-width": 2.2, tabindex: 0, style: "cursor:pointer" }, svg);
    const title = "Cycle " + c.cycle + " · " + c.plan.agents.length + " agents";
    const info = (c.reflection && c.reflection.summary) || c.plan.reasoningSummary;
    const meta = "action: " + action;
    r.addEventListener("mouseenter", (ev) => { showTip(title, info.slice(0, 140), meta, ev); r.setAttribute("stroke-width", "4"); });
    r.addEventListener("mousemove", moveTip);
    r.addEventListener("mouseleave", () => { hideTip(); r.setAttribute("stroke-width", "2.2"); });
    const pick = () => {
      tlDetail.innerHTML = "";
      tlDetail.appendChild(el("span", { class: "m", text: meta }));
      tlDetail.appendChild(document.createElement("br"));
      tlDetail.appendChild(el("b", { text: title + ": " }));
      tlDetail.appendChild(document.createTextNode(info));
    };
    r.addEventListener("click", pick);
    r.addEventListener("focus", pick);
    const tx = svgEl("text", { x: bx + bw / 2, y: base + 20, "text-anchor": "middle", "font-family": "JetBrains Mono,monospace", "font-size": 11.5, "font-weight": 700, fill: "#6d6883" }, svg);
    tx.textContent = "C" + c.cycle;
  });
  $("#tlChart").appendChild(svg);
  tlDetail.textContent = "Tap any cycle block above to inspect its reasoning and reflection.";
}

/* ---------------- verified / uncertain / rejected ---------------- */
const fillList = (id, items, emptyText) => {
  const ul = $(id);
  if (!items.length) { ul.appendChild(el("li", { class: "empty", text: emptyText })); return; }
  items.forEach((t) => ul.appendChild(el("li", { text: t })));
};
fillList("#verified-list", DATA.verifiedFindings, "No verified findings recorded yet.");
fillList("#uncertain-list", DATA.openUncertainties, "No open uncertainties logged.");
fillList("#rejected-list", DATA.rejectedLessons, "No rejected or inconclusive directions yet.");

/* ---------------- Pareto & Matrix ---------------- */
const paretoWrap = $("#pareto-svg-wrap");
const matrixWrap = $("#matrix-table-wrap");
if (!DATA.matrixRows.length) {
  paretoWrap.appendChild(el("p", { class: "empty", text: "No experiment matrix rows yet — plug in a benchmark to plot the Pareto frontier." }));
  matrixWrap.appendChild(el("p", { class: "empty", style: "padding:14px", text: "Matrix is empty." }));
} else {
  const readVal = (metrics, key) => {
    const parts = key.split(".");
    return metrics && metrics[parts[0]] && typeof metrics[parts[0]][parts[1]] === "number" ? metrics[parts[0]][parts[1]] : undefined;
  };
  const objList = DATA.paretoObjectives || [];
  const frontierIds = new Set((DATA.pareto ? DATA.pareto.frontier : []).map((r) => r.iterationId));
  if (objList.length >= 2) {
    const xObj = objList[0], yObj = objList[1];
    const pts = DATA.matrixRows.map((row) => ({ row, x: readVal(row.metrics, xObj.key), y: readVal(row.metrics, yObj.key) })).filter((p) => p.x !== undefined && p.y !== undefined);
    const W = 720, H = 300, P = 52;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
    const sx = (v) => P + ((v - xMin) / (xMax - xMin || 1)) * (W - P * 2);
    const sy = (v) => H - P - ((v - yMin) / (yMax - yMin || 1)) * (H - P * 2);
    const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Pareto frontier scatter plot" });
    svgEl("line", { x1: P, y1: H - P, x2: W - P, y2: H - P, stroke: INK, "stroke-width": 2.5 }, svg);
    svgEl("line", { x1: P, y1: P, x2: P, y2: H - P, stroke: INK, "stroke-width": 2.5 }, svg);
    const xl = svgEl("text", { x: W / 2, y: H - 14, "text-anchor": "middle", "font-size": 12.5, "font-weight": 800, fill: "#6d6883" }, svg);
    xl.textContent = xObj.label + " (" + xObj.direction + ")";
    const yl = svgEl("text", { x: 18, y: H / 2, "text-anchor": "middle", "font-size": 12.5, "font-weight": 800, fill: "#6d6883", transform: "rotate(-90 18 " + (H / 2) + ")" }, svg);
    yl.textContent = yObj.label + " (" + yObj.direction + ")";
    const fPts = pts.filter((p) => frontierIds.has(p.row.iterationId)).sort((a, b) => a.x - b.x);
    if (fPts.length >= 2) {
      svgEl("polyline", { fill: "none", stroke: "#3d6df2", "stroke-width": 2.5, "stroke-dasharray": "5 4", points: fPts.map((p) => sx(p.x) + "," + sy(p.y)).join(" ") }, svg);
    }
    pts.forEach((p) => {
      const onFront = frontierIds.has(p.row.iterationId);
      const c = svgEl("circle", { cx: sx(p.x), cy: sy(p.y), r: onFront ? 8 : 6, fill: onFront ? "#ffd54a" : "#7dd9a0", stroke: INK, "stroke-width": 2.5 }, svg);
      c.addEventListener("mouseenter", (ev) => showTip(p.row.label, xObj.label + ": " + p.x.toFixed(4) + " · " + yObj.label + ": " + p.y.toFixed(4), onFront ? "Pareto optimal" : "dominated", ev));
      c.addEventListener("mousemove", moveTip);
      c.addEventListener("mouseleave", hideTip);
      const lbl = svgEl("text", { x: sx(p.x) + 11, y: sy(p.y) + 4, "font-size": 11.5, "font-family": "JetBrains Mono,monospace", "font-weight": 700, fill: INK }, svg);
      lbl.textContent = p.row.label;
    });
    paretoWrap.appendChild(svg);
  }
  const thead = el("thead", {}, [el("tr", {}, ["Iteration", "Label", "Frontier", "Status", "Seed", "Hardware", ...objList.map((o) => o.label)].map((h) => el("th", { text: h })))]);
  const tbody = el("tbody", {}, DATA.matrixRows.map((row) => el("tr", {}, [
    el("td", { class: "mono", text: row.iterationId }),
    el("td", { text: row.label }),
    el("td", {}, [el("span", { class: "pill " + (frontierIds.has(row.iterationId) ? "ok" : "slate"), text: frontierIds.has(row.iterationId) ? "Pareto" : "dominated" })]),
    el("td", {}, [el("span", { class: "pill " + pillTone(row.verificationStatus), text: row.verificationStatus })]),
    el("td", { class: "mono", text: String(row.seed) }),
    el("td", { text: row.hardware.device }),
    ...objList.map((o) => {
      const v = readVal(row.metrics, o.key);
      return el("td", { class: "mono", text: v === undefined ? "—" : String(Number(v.toFixed(4))) });
    }),
  ])));
  matrixWrap.appendChild(el("table", {}, [thead, tbody]));
}

/* ---------------- Run notes (decisions + warnings/restarts) ---------------- */
const flagItems = [];
DATA.decisions.forEach((d) => {
  flagItems.push({
    s: d.status === "pending" ? "you" : "fixed",
    when: d.id,
    title: d.title,
    what: d.summary,
    did: d.status === "pending" ? "Waiting for your approval before continuing." : ("Status: " + d.status + (d.humanResponse ? " — " + d.humanResponse : "")),
    you: d.status === "pending" ? ("npm run hypo -- approve " + d.id + ' --note "Approved direction"') : null,
  });
});
DATA.events.filter((e) => e.event === "swarm_resumed" || e.severity === "error" || e.severity === "warn").slice(0, 8).forEach((e) => {
  flagItems.push({
    s: e.event === "swarm_resumed" ? "fixed" : "warn",
    when: fmtClock(e.timestamp) + " · " + e.phase,
    title: e.event.replaceAll("_", " "),
    what: e.message.slice(0, 180),
    did: e.event === "swarm_resumed" ? "Resumed cleanly from saved checkpoint without repeating completed cycles." : "Recorded verbatim in night-shift.log for review.",
    you: null,
  });
});
if (!flagItems.length) {
  flagItems.push({ s: "fixed", when: "ALL CLEAR", title: "No decisions or warnings recorded", what: "Clean run with no blocking interruptions.", did: "Ready to review findings and logs.", you: null });
}
const sLabel = {
  fixed: ["ok", "✅ handled"],
  warn: ["warn", "⏸ watch"],
  you: ["you", "✋ needs you"],
};
const drawFlags = (filter) => {
  const list = $("#flagList");
  list.innerHTML = "";
  flagItems.filter((x) => filter === "all" || x.s === filter).forEach((x) => {
    const [cls, label] = sLabel[x.s];
    const dl = el("dl", {}, [
      el("dt", { text: "What happened" }),
      el("dd", { text: x.what }),
      el("dt", { text: "What happened next" }),
      el("dd", { text: x.did }),
    ]);
    const card = el("article", { class: "flag" }, [
      el("div", { class: "top" }, [el("span", { class: "when", text: x.when }), el("span", { class: "pill " + cls, text: label })]),
      el("h3", { text: x.title }),
      dl,
    ]);
    if (x.you) {
      const btn = el("button", {
        class: "copy-btn",
        text: "Copy command",
        onclick: async () => {
          try { await navigator.clipboard.writeText(x.you); btn.textContent = "Copied"; } catch { btn.textContent = "Select manually"; }
        },
      });
      card.appendChild(el("div", { class: "cmd-line" }, [el("span", { text: x.you }), btn]));
    }
    list.appendChild(card);
  });
};
drawFlags("all");
$$("[data-f]").forEach((b) => b.addEventListener("click", () => {
  $$("[data-f]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  drawFlags(b.dataset.f);
}));

/* ---------------- completion gauge & token bars ---------------- */
const pct = S.totalAgentsSpawned > 0 ? Math.round((S.agentsSucceeded / S.totalAgentsSpawned) * 100) : 100;
const gSvg = svgEl("svg", { viewBox: "0 0 240 150" });
const cx = 120, cy = 128, r = 96;
const arc = (a0, a1) => {
  const pt = (a) => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
  return "M" + x0 + " " + y0 + " A" + r + " " + r + " 0 " + (a1 - a0 > 0.5 ? 1 : 0) + " 1 " + x1 + " " + y1;
};
svgEl("path", { d: arc(0, 1), stroke: INK, "stroke-width": 26, fill: "none", "stroke-linecap": "round" }, gSvg);
svgEl("path", { d: arc(0, 1), stroke: "#f1ede3", "stroke-width": 19, fill: "none", "stroke-linecap": "round" }, gSvg);
svgEl("path", { d: arc(0, Math.max(0.02, pct / 100)), stroke: "#57c785", "stroke-width": 19, fill: "none", "stroke-linecap": "round" }, gSvg);
const gTxt = svgEl("text", { x: cx, y: cy - 20, "text-anchor": "middle", "font-family": "JetBrains Mono,monospace", "font-size": 34, "font-weight": 700, fill: INK }, gSvg);
gTxt.textContent = pct + "%";
const gSub = svgEl("text", { x: cx, y: cy + 4, "text-anchor": "middle", "font-family": "Nunito,sans-serif", "font-size": 13, "font-weight": 800, fill: "#6d6883" }, gSvg);
gSub.textContent = "agents succeeded";
$("#gauge").appendChild(gSvg);
$("#gauge-summary").appendChild(el("p", { style: "margin:0;font-weight:700", text: S.agentsSucceeded + " ok · " + S.agentsFailed + " failed · " + S.agentsSkipped + " skipped" }));
$("#gauge-summary").appendChild(el("p", { class: "note", text: "Revoked: " + S.agentsRevoked + " · Blocked by policy: " + S.agentsBlockedPolicy }));

// Token bar chart
const tRows = [
  ["Tokens used", S.totalTokensUsed, "#ffd54a"],
  ["Tokens saved", S.totalTokensSaved, "#7dd9a0"],
];
const tMax = Math.max(1, ...tRows.map((x) => x[1]));
const tSvg = svgEl("svg", { viewBox: "0 0 520 120" });
tRows.forEach(([label, val, col], idx) => {
  const y = 18 + idx * 48;
  const lt = svgEl("text", { x: 120, y: y + 20, "text-anchor": "end", "font-family": "Nunito,sans-serif", "font-size": 14, "font-weight": 800, fill: INK }, tSvg);
  lt.textContent = label;
  const w = Math.max(6, (val / tMax) * 280);
  svgEl("rect", { x: 132, y: y + 4, width: w, height: 24, rx: 7, fill: col, stroke: INK, "stroke-width": 2.5 }, tSvg);
  const vt = svgEl("text", { x: 140 + w, y: y + 21, "font-family": "JetBrains Mono,monospace", "font-size": 13, "font-weight": 700, fill: INK }, tSvg);
  vt.textContent = fmtTok(val);
});
$("#token-bars").appendChild(tSvg);

/* ---------------- rules & crew ---------------- */
const rulesData = [
  ["🔒", "Read-only evidence", "Report generation reads saved artifacts and never alters night-shift.log."],
  ["💾", "Checkpoint recovery", restarts + " resume event(s) logged cleanly with zero lost cycles."],
  ["🤚", "Human-in-the-loop", S.pendingDecisions + " pending decision(s) waiting; " + (DATA.decisions.length - S.pendingDecisions) + " resolved."],
];
rulesData.forEach(([ico, h, p]) => {
  $("#rules-grid").appendChild(el("div", { class: "rule" }, [
    el("div", { class: "big", text: ico }),
    el("h3", { text: h }),
    el("p", { text: p }),
  ]));
});

const crewCounts = {};
cycles.forEach((c) => {
  c.plan.agents.forEach((a) => {
    const key = a.backend + " / " + a.mode;
    crewCounts[key] = (crewCounts[key] || 0) + 1;
  });
});
const crewPalette = [["happy", "#7dd9a0"], ["normal", "#9db8ff"], ["wink", "#b9a4ff"], ["stern", "#ff9a8f"], ["happy", "#ffd54a"]];
const crewEntries = Object.entries(crewCounts);
if (cycles.length) crewEntries.push(["omega orchestrator", cycles.length]);
crewEntries.forEach(([name, count], idx) => {
  const [mood, col] = crewPalette[idx % crewPalette.length];
  $("#crew").appendChild(el("div", { class: "m" }, [
    makeBot(mood, col, ""),
    el("div", {}, [el("b", { text: name }), el("small", { text: count + (name === "omega orchestrator" ? " cycles planned" : " agent slots") })]),
  ]));
});
if (!crewEntries.length) $("#crew").appendChild(el("p", { class: "empty", text: "No agents recorded yet." }));

/* ---------------- Agent Swarm DAG ---------------- */
const swarmBox = $("#swarm-box");
if (!cycles.length) {
  swarmBox.appendChild(el("div", { class: "card empty", text: "No dynamic swarm cycles recorded in this run directory." }));
} else {
  cycles.forEach((cycle) => {
    const card = el("div", { class: "card", style: "margin-bottom:20px" });
    card.appendChild(el("h3", { text: "Cycle " + cycle.cycle + " — " + cycle.plan.agents.length + " dynamic specialists" }));
    card.appendChild(el("p", { class: "note", style: "margin:6px 0 12px", text: cycle.plan.reasoningSummary }));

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
    const boxW = 240, boxH = 74, gapX = 72, gapY = 20, pad = 18;
    const svgW = (maxCol + 1) * boxW + maxCol * gapX + pad * 2;
    const svgH = Math.max(140, maxRows * boxH + (maxRows - 1) * gapY + pad * 2);
    const pos = {};
    Object.entries(cols).forEach(([dStr, list]) => {
      const d = Number(dStr);
      const colH = list.length * boxH + (list.length - 1) * gapY;
      const startY = (svgH - colH) / 2;
      list.forEach((agent, i) => { pos[agent.id] = { x: pad + d * (boxW + gapX), y: startY + i * (boxH + gapY) }; });
    });
    const svg = svgEl("svg", { viewBox: "0 0 " + svgW + " " + svgH, role: "img", "aria-label": "Cycle " + cycle.cycle + " agent dependency graph" });
    const defs = svgEl("defs", {}, svg);
    const marker = svgEl("marker", { id: "arrow-" + cycle.cycle, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" }, defs);
    svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: INK }, marker);
    cycle.plan.agents.forEach((agent) => {
      const to = pos[agent.id];
      agent.dependsOn.forEach((depId) => {
        const from = pos[depId];
        if (!from || !to) return;
        const x1 = from.x + boxW, y1 = from.y + boxH / 2, x2 = to.x, y2 = to.y + boxH / 2, mid = (x1 + x2) / 2;
        svgEl("path", { d: "M " + x1 + " " + y1 + " C " + mid + " " + y1 + ", " + mid + " " + y2 + ", " + x2 + " " + y2, fill: "none", stroke: INK, "stroke-width": 2, "marker-end": "url(#arrow-" + cycle.cycle + ")" }, svg);
      });
    });

    const detail = el("div", { class: "dag-detail" }, [el("span", { class: "empty", text: "Click any agent node above to inspect its prompt, stop condition, findings, and token usage." })]);
    const renderDetail = (agent) => {
      const res = cycle.agentResults[agent.id];
      detail.innerHTML = "";
      detail.appendChild(el("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap" }, [
        el("span", { class: "pill " + pillTone(cycle.agentStatuses[agent.id]), text: cycle.agentStatuses[agent.id] || "pending" }),
        el("span", { class: "pill info", text: agent.backend + "/" + agent.mode }),
        el("strong", { text: agent.role }),
      ]));
      if (res) {
        detail.appendChild(el("p", { style: "margin:8px 0 4px", text: res.summary }));
        detail.appendChild(el("p", { class: "mono", style: "margin:0;color:var(--muted)", text: Math.round(res.durationMs / 1000) + "s · " + res.tokensUsed.toLocaleString() + " tok · confidence " + res.confidence }));
      }
      detail.appendChild(el("pre", { text: agent.taskPrompt }));
    };

    cycle.plan.agents.forEach((agent) => {
      const p = pos[agent.id];
      const st = cycle.agentStatuses[agent.id] || "pending";
      const g = svgEl("g", { class: "dag-node", tabindex: 0, role: "button" }, svg);
      svgEl("rect", { class: "box", x: p.x, y: p.y, width: boxW, height: boxH, rx: 12, fill: "#fff", stroke: INK, "stroke-width": 2.5 }, g);
      svgEl("rect", { x: p.x + 2, y: p.y + 2, width: boxW - 4, height: 10, rx: 9, fill: colorHex(st) }, g);
      const t1 = svgEl("text", { x: p.x + 12, y: p.y + 32, "font-size": 12.5, "font-weight": 800, fill: INK }, g);
      t1.textContent = agent.role.length > 28 ? agent.role.slice(0, 27) + "…" : agent.role;
      const t2 = svgEl("text", { x: p.x + 12, y: p.y + 50, "font-size": 11, fill: "#6d6883", "font-family": "JetBrains Mono,monospace" }, g);
      t2.textContent = agent.backend + " · " + agent.mode;
      const t3 = svgEl("text", { x: p.x + 12, y: p.y + 65, "font-size": 10.8, fill: INK, "font-family": "JetBrains Mono,monospace", "font-weight": 700 }, g);
      t3.textContent = st;
      g.addEventListener("click", () => renderDetail(agent));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); renderDetail(agent); } });
    });
    card.appendChild(el("div", { class: "dag-wrap" }, [svg]));
    card.appendChild(detail);

    const timed = cycle.plan.agents.map((a) => ({ a, r: cycle.agentResults[a.id] })).filter((x) => x.r && x.r.durationMs > 0);
    if (timed.length) {
      const minT = Math.min(...timed.map((x) => Date.parse(x.r.startedAt)));
      const maxT = Math.max(...timed.map((x) => Date.parse(x.r.finishedAt)));
      const span = Math.max(1, maxT - minT);
      timed.forEach(({ a, r }) => {
        const left = ((Date.parse(r.startedAt) - minT) / span) * 100;
        const width = Math.max(2, ((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / span) * 100);
        card.appendChild(el("div", { class: "gantt-row" }, [
          el("span", { class: "gantt-label", text: a.id }),
          el("div", { class: "gantt-track" }, [el("div", { class: "gantt-bar", style: "left:" + left + "%;width:" + width + "%;background:" + colorHex(r.status) })]),
          el("span", { class: "gantt-dur", text: (r.durationMs / 1000).toFixed(1) + "s" }),
        ]));
      });
    }
    swarmBox.appendChild(card);
  });
}

/* ---------------- hypotheses / journal / logs ---------------- */
const hypoBox = $("#hypo-box");
if (!DATA.hypothesisGraph.nodes.length) {
  hypoBox.appendChild(el("p", { class: "empty", text: "No hypothesis nodes recorded yet." }));
} else {
  DATA.hypothesisGraph.nodes.forEach((n) => {
    hypoBox.appendChild(el("div", { style: "padding:10px 0;border-bottom:1.5px solid #e7e0d2" }, [
      el("div", { style: "display:flex;gap:6px;flex-wrap:wrap;align-items:center" }, [
        el("span", { class: "pill " + pillTone(n.verdict), text: n.verdict }),
        el("strong", { text: n.title }),
      ]),
      el("p", { class: "note", style: "margin:4px 0 0", text: n.summary }),
    ]));
  });
}

const jBox = $("#journal-box");
if (!DATA.journal.length) {
  jBox.appendChild(el("p", { class: "empty", text: "No journal entries recorded yet." }));
} else {
  DATA.journal.forEach((j) => {
    jBox.appendChild(el("div", { style: "padding:10px 0;border-bottom:1.5px solid #e7e0d2" }, [
      el("div", { style: "display:flex;gap:6px;flex-wrap:wrap;align-items:center" }, [
        el("span", { class: "pill " + pillTone(j.outcome), text: j.outcome }),
        el("span", { class: "mono", style: "color:var(--muted)", text: j.id }),
      ]),
      el("div", { style: "font-weight:800;margin-top:4px", text: j.question }),
      el("p", { class: "note", style: "margin:3px 0 0", text: j.interpretation }),
    ]));
  });
}

const logList = $("#log-list");
const logFilter = $("#log-filter");
const logSearch = $("#log-search");
const renderLogs = () => {
  const sev = logFilter.value;
  const q = logSearch.value.trim().toLowerCase();
  const filtered = DATA.events.filter((e) =>
    (sev === "all" || e.severity === sev) &&
    (!q || (e.event + " " + e.message + " " + e.agent + " " + e.phase).toLowerCase().includes(q))
  );
  $("#log-count").textContent = filtered.length + " / " + DATA.events.length + " shown";
  logList.innerHTML = "";
  if (!filtered.length) {
    logList.appendChild(el("div", { class: "empty", style: "padding:14px", text: "No matching events." }));
    return;
  }
  filtered.forEach((e) => {
    logList.appendChild(el("div", { class: "log-row" }, [
      el("span", { class: "mono", style: "color:var(--muted)", text: e.timestamp.replace("T", " ").slice(0, 19) }),
      el("span", {}, [el("span", { class: "pill " + pillTone(e.severity), text: e.severity })]),
      el("span", { class: "mono", style: "overflow:hidden;text-overflow:ellipsis", text: e.agent }),
      el("span", { text: e.event + ": " + e.message }),
    ]));
  });
};
logFilter.addEventListener("change", renderLogs);
logSearch.addEventListener("input", renderLogs);
renderLogs();

/* ---------------- reveal on scroll ---------------- */
const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => {
  if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}), { threshold: 0.06 }) : null;
$$(".reveal").forEach((sec) => { if (io) io.observe(sec); else sec.classList.add("in"); });
})();
</script>
</body>
</html>
`;
}
