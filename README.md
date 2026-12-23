# Project-Hypo

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](tsconfig.json)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000.svg)](web/package.json)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933.svg)](package.json)

**Project-Hypo** is an autonomous, long-running AI/ML research engineer. Given a single research objective, it plans dynamic multi-agent cycles, delegates implementation and auditing to headless coding workers, enforces evaluation and safety gates, persists findings across crashes and restarts, and compiles a standalone interactive **Morning Report** (`HTML` + `Markdown`).

It combines **Omega** (`@future-agi/omega-core`) for dynamic DAG orchestration, reflection, and memory with **Tirion** headless workers for code edits, audits, debugging, and local GPU experiments — exposed through both a **Next.js 15 Web Cockpit** and stdio **MCP servers**.

---

## Architecture

```mermaid
flowchart LR
  U["User (Web UI / Tirion Chat)"] --> API["ui:api (:4177) / MCP Servers"]
  API --> O["Omega DynamicSwarmOrchestrator"]
  O --> L["Single-Writer Lock (Shared) or Git Worktree"]
  L --> T["Headless Tirion Workers (build / ask / plan)"]
  O --> C["Optional Architect Route (omega-claude)"]
  T --> G["Policy Gate / Eval Gate / Protected Paths"]
  G --> K["SQLite Matrix · Journal · Hypothesis Graph · RAG · Log"]
  K --> R["Interactive Morning Report (HTML + MD)"]
```

## What the Agents Do

In each planning **cycle**, Project-Hypo reads persistent state (prior cycles, resolved approvals, experiment history, and open blockers), authors a fresh **dynamic agent DAG**, runs read-only audits in parallel while serializing code-writing `build` workers, reflects on evidence, and decides whether to spawn the next cycle, escalate a decision to the user, or stop.

| Agent / Backend | Mode | What It Does |
|---|---|---|
| **Omega Orchestrator** (`codex-oauth` / `gpt-5.6-terra`) | plan / reflect | Designs each cycle's specialist DAG, tracks blockers and approvals, evaluates trade-offs, and selects the next action. |
| **Tirion Build Workers** (`tirion-gpt` / `gpt-6-luna`) | `build` | Writes code, builds pipelines, runs training and evaluation commands, executes tests, and repairs bugs. |
| **Tirion Audit Workers** (`tirion-gpt` / `gpt-6-luna`) | `ask` / `plan` | Runs parallel read-only code reviews, data/leakage audits, schema checks, and artifact verification. |
| **Optional Architect** (`omega-claude` / `claude-sonnet-5`) | `plan` | Synthesizes experiment contracts, validation rules, and execution specs between audits and builders. |
| **Research Tools MCP** (`src/mcp/research-tools.ts`) | stdio MCP | Provides web search, URL reading, PDF text extraction, arXiv search, downloads, and offline SQLite RAG. |

## Core Capabilities

- **Dynamic DAG Swarm:** Plans specialist teams per cycle instead of running a fixed script; tracks dependencies, durations, tokens, and status per node.
- **Crash-Safe Checkpoint Resume:** Saves state to `state/swarm-checkpoint.json` after every step so an interrupted session resumes cleanly from the next cycle without redoing completed work.
- **Shared-Workspace Single-Writer Lock & Worktree Isolation:** Runs parallel read-only audits alongside at most one `build` writer in shared-workspace mode (ideal for large local datasets), while keeping optional isolated git worktrees via `WorktreeManager`.
- **Configurable Human-in-the-Loop Modes:** Supports `readonly`, `manual`, and `auto` approval modes with resolved-decision memory and semantic duplicate detection so agents do not re-ask approved questions.
- **Persistent Research Memory:** Stores structured history across an append-only `ResearchJournal`, SQLite `EvolutionMatrix`, `HypothesisGraph`, multi-objective Pareto frontier, and offline `LocalRagIndex`.
- **Windows-Safe Long Prompts:** Automatically passes oversized planner prompts through `planner.agent.json` and oversized Tirion prompts via `--prompt "@<file>"`.
- **Standalone Morning Report:** Generates an offline, XSS-safe interactive `morning-report.html` (night-to-dawn sky hero, sticky notes, stadium scoreboard, comic cycle panels, interactive timeline, Pareto & Matrix box score, filterable run notes, crew mascots, Agent Swarm DAG, and searchable event log) plus a companion `morning-report.md`.
- **Evidence & Safety Guardrails:** Blocks edits to protected evaluation/split paths, validates Omega specs and workflows, and keeps `night-shift.log` strictly append-only.

---

## Quick Start

### Prerequisites
- **Node.js ≥ 22** and **npm**
- **Tirion CLI** installed and authenticated (for `tirion-gpt` workers)
- **OpenAI Codex OAuth** (via Omega) and/or **Anthropic API key / Claude Code** (for planning)
- Optional: NVIDIA GPU + CUDA-enabled PyTorch for GPU workloads inside target repositories

### 1. Install Dependencies
```powershell
npm install
npm --prefix web install
```

### 2. Configure Environment
Export any needed variables from `.env.example` into your shell (`.env` files are gitignored and never loaded automatically):

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Optional key for Anthropic/Claude planner routes. |
| `OPENAI_API_KEY` / `TIRION_OPENAI_KEY` | Optional keys passed to Tirion workers when not using CLI auth. |
| `HYPO_UI_API_PORT` | Backend API port (default: `4177`). |
| `HYPO_MAX_WALL_CLOCK_MINUTES` | Max wall-clock budget for Auto mode (default: `480`). |

### 3. Start the Web Cockpit (Two Terminals)
```powershell
# Terminal 1 — Orchestrator & Streaming API (http://127.0.0.1:4177)
npm run ui:api

# Terminal 2 — Next.js 15 Web UI (http://127.0.0.1:3000)
npm run ui:dev
```
Open `http://127.0.0.1:3000`, select a target project folder, choose an approval mode (`Read-only`, `Manual`, or `Auto`), and submit a research objective.

### 4. Morning Report & Approval CLI
```powershell
npm run hypo -- report --dir "<PATH_TO_RUN_DIR>" --out reports
npm run hypo -- decisions --dir "<PATH_TO_RUN_DIR>"
npm run hypo -- approve <decisionId> --note "Approved direction" --dir "<PATH_TO_RUN_DIR>"
```

### 5. Use via Tirion MCP
Copy `tirion-settings.example.toml` to `tirion-settings.toml` and fill in your local path (see [`docs/TIRION_MCP.md`](docs/TIRION_MCP.md)):
```powershell
npx tsc -p tsconfig.json --noEmit false --outDir dist
npm run mcp            # project-hypo orchestrator MCP server
npm run mcp:research   # hypo-research web/PDF/arXiv/RAG MCP server
```

---

## Project Structure

```text
Project-Hypo/
├── src/
│   ├── engine/          # ResearchSupervisor, ResearchBrain, checkpoints, DecisionStore
│   ├── swarm/           # DynamicSwarmOrchestrator, DAG validator, executor, single-writer lock
│   ├── workers/         # TirionWorker, patch policy gate, WorktreeManager, schemas
│   ├── knowledge/       # SQLite EvolutionMatrix, ResearchJournal, HypothesisGraph, LocalRagIndex
│   ├── reporting/       # Morning Report generator (HTML, Markdown, CLI, data loader)
│   ├── mcp/             # project-hypo & hypo-research stdio MCP servers
│   ├── ui/              # HTTP/SSE backend (server.ts, omega-stream.ts, claude-stream.ts)
│   ├── pareto/          # Multi-objective Pareto frontier calculation
│   ├── benchmarks/      # Target contract & deterministic stub target for tests
│   ├── logging/         # Structured append-only NightShiftLogger
│   └── schemas/         # Shared Zod schemas
├── web/                 # Next.js 15 frontend cockpit (React 19, Tailwind, Recharts, KaTeX)
├── tests/               # Node test-runner suites (engine, swarm, workers, mcp, rag, knowledge, reporting)
├── docs/                # TIRION_MCP.md and vision.md
├── runs/                # Verbatim Night-Shift audit log (night-shift.log)
├── reports/             # Sample Morning Report output (HTML, Markdown, figures & receipts)
├── omega/ & .omega/     # Omega adapter manifest, framework bundle & first-run posture
├── scripts/             # check-scaffold.ts & register-tirion-adapter.ts
├── omega.*.json         # Portable Omega agent, workflow, eval, simulation & capability specs
├── AGENTS.md            # Operating rules & proof posture
└── LICENSE              # Apache-2.0
```

## Verification & Quality Checks

```powershell
npm run typecheck
npm --prefix web run typecheck
npm test
omega validate --spec omega.agent.json --json
omega workflow validate omega.workflow.json --json
omega framework check .omega/framework/project-hypo/omega.framework.json --json
```

## Night-Shift Artifacts

- **Run log:** [`runs/night-shift.log`](runs/night-shift.log) (append-only, timestamped audit log)
- **Morning Report:** [`reports/morning-report.html`](reports/morning-report.html) · [`reports/morning-report.md`](reports/morning-report.md)

## AI Tools Used (Besides Tirion)

- **Omega (`@future-agi/omega-core`) & OpenAI Codex OAuth (`gpt-5.6-terra`)** — dynamic DAG planning, cycle reflection, and orchestration.
- **Anthropic Claude Code (`claude-sonnet-5`)** — optional architecture/planning specialist backend (`omega-claude`).
- **Google Antigravity** — development assistance for debugging, repository audit, documentation, and report tooling.
- **Non-LLM library:** DiceBear (`@dicebear/core` + `@dicebear/collection`) for UI avatars.

## Docs & License

- [`docs/vision.md`](docs/vision.md) — design philosophy and autonomous research engineer goals
- [`docs/TIRION_MCP.md`](docs/TIRION_MCP.md) — Tirion IDE MCP registration guide
- [`AGENTS.md`](AGENTS.md) — portable operating rules and proof posture
- Licensed under [Apache-2.0](LICENSE)
