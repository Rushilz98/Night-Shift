<div align="center">

# HypnosAI

### Give it a research question. Wake up to evidence.

**An autonomous AI/ML research engineer built for WeMakeDevs Nightshift.**
> Explore the complete [System Architecture](ARCHITECTURE(1).md) for an in-depth breakdown of HypnosAI's multi-agent orchestration, specialist agent roles, Omega and Tirion integrations, research memory, and autonomous execution workflows.

[![License](https://img.shields.io/badge/License-Apache--2.0-blue?style=flat-square)](LICENSE)
[![Omega](https://img.shields.io/badge/Orchestration-Omega-7C3AED?style=flat-square)](https://github.com/future-agi/omega)
[![Tirion](https://img.shields.io/badge/Coding_Workers-Tirion-0891B2?style=flat-square)](https://www.wemakedevs.org/hackathons/nightshift)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square)](tsconfig.json)
[![Next.js](https://img.shields.io/badge/Next.js-15-111827?style=flat-square)](web/package.json)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square)](package.json)
[![Memory](https://img.shields.io/badge/Memory-SQLite-0369A1?style=flat-square)](#research-memory)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Architecture](ARCHITECTURE(1).md) · [Morning Report](reports/morning-report.html)

</div>

## The problem

Research is not a single coding task. Every hypothesis can lead to dozens of architectural variants, loss formulations, training configurations, failed runs and follow-up questions. Researchers spend hours implementing, debugging, comparing and documenting these experiments instead of deciding what scientific question matters next.

HypnosAI turns that workload into a persistent research process. Point it at an existing research repository, describe the objective and choose an approval policy. It coordinates specialist workers, investigates evidence, modifies code, executes experiments using the target environment, and uses the resulting evidence to decide what to try next.

**The researcher owns the scientific direction. HypnosAI owns the experimental workflow.**

<img width="931" height="683" alt="image" src="https://github.com/user-attachments/assets/4731e51a-05be-4fdb-b81d-024911a06dae" />

## How it works

```mermaid
flowchart TD
    U[Research objective + target repository] --> O[Omega: plan specialist DAG]
    O --> A[Parallel read-only audits]
    A --> T[Tirion: implement and execute]
    T --> G[Policy and evaluation gates]
    G --> M[Persistent research memory]
    M --> D{Reflect and decide}
    D -->|Next hypothesis| O
    D -->|Needs guidance| H[Human decision]
    H --> O
    D -->|Finish| R[Interactive Morning Report]
    classDef input fill:#DBEAFE,stroke:#2563EB,color:#172554
    classDef omega fill:#EDE9FE,stroke:#7C3AED,color:#2E1065
    classDef worker fill:#CFFAFE,stroke:#0891B2,color:#164E63
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef result fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class U,H input
    class O,D omega
    class A,T worker
    class G gate
    class M,R result
```

Unlike a fixed pipeline, each cycle can assemble a different team based on previous findings, unresolved blockers and the current objective.


## What makes HypnosAI different

| Capability | Research value |
|---|---|
| Dynamic specialist DAG | Replans the team and dependencies as evidence changes. |
| Headless coding workers | Delegates implementation, debugging, tests and target-repository experiments to Tirion. |
| Persistent research state | Carries findings and decisions across cycles and restarts. |
| Parallel audits, controlled writes | Allows independent reviews without concurrent shared-workspace writers. |
| Multi-objective comparison | Preserves trade-offs rather than reducing research to one score. |
| Human oversight | Supports read-only, manual and auto modes with remembered decisions. |
| Evidence-first reporting | Produces a portable report alongside the underlying audit trail. |

## Built with Omega and Tirion

**Omega** (`@future-agi/omega-core`) is the orchestration foundation. HypnosAI uses it for planning and reflection through its dynamic swarm layer, with portable agent/workflow specifications and persistent state. The planner selects specialist tasks, dependencies and follow-up actions rather than merely executing a hard-coded chain.

**Tirion** is a runtime participant, not just a development assistant. Headless `build` workers modify the target repository, execute training and evaluation commands and repair failures. `ask` and `plan` workers provide read-only investigation and review. The integration follows the external coding-worker pattern described in the project's [MCP guide](docs/TIRION_MCP.md).

```mermaid
flowchart LR
    O[Omega planner] --> B[Tirion build]
    O --> A[Tirion ask / plan]
    O -. optional .-> C[Claude architect]
    B --> G[Policy + eval]
    A --> E[Evidence]
    G --> E
    C --> E
    E --> O
    classDef purple fill:#EDE9FE,stroke:#7C3AED,color:#2E1065
    classDef cyan fill:#CFFAFE,stroke:#0891B2,color:#164E63
    classDef amber fill:#FEF3C7,stroke:#D97706,color:#78350F
    class O,C purple
    class B,A cyan
    class G,E amber
```

The optional SonarQube quality-gate seam is documented separately from the existing policy/evaluation mechanisms; a successful external scan is not claimed here.

## Web Cockpit

The custom Next.js 15 interface is the researcher's control surface. Select a target folder, submit an objective and choose the level of autonomy. The HTTP/SSE backend streams orchestration activity, allowing the interface to represent ongoing agent work rather than treating a long-running research session as a single chat response.

The cockpit is backed by React 19, Tailwind, Recharts and KaTeX. The project also uses DiceBear for agent avatars. Agent progress, decisions and research outputs are grounded in the runtime's state and event stream; the standalone report provides a separate view after execution.

## Research memory

| Store | Purpose |
|---|---|
| Research Journal | Chronological record of research activity and decisions. |
| Evolution Matrix | SQLite-backed comparison of experimental iterations. |
| Hypothesis Graph | Links observations, hypotheses, interventions and findings. |
| Local RAG | Offline indexing and retrieval of research context. |
| Pareto frontier | Identifies non-dominated candidates across objectives. |
| Decision Store | Retains pending and resolved human decisions. |
| Checkpoint and event log | Supports resumption and auditability. |

## The Morning Report

The report is a standalone HTML experience with a Markdown companion, designed to remain useful without a running frontend. It includes an interactive timeline, agent DAG, experiment matrix, Pareto comparison, filterable notes and searchable event history, presented through a distinctive night-to-dawn visual theme.

Explore the checked-in [HTML report](reports/morning-report.html), [Markdown report](reports/morning-report.md) and [night-shift audit log](runs/night-shift.log). These artifacts are the place to inspect evidence, not a substitute for validating the underlying experiments.

## Example research objective

> Extend a lightweight image dehazing model into a temporally consistent video model. Investigate knowledge distillation and custom composite losses, preserve the evaluation split, and compare reconstruction quality, temporal stability and inference cost. Use the available GPU and report failed as well as successful hypotheses.

This is an illustrative workload, not a claim of completed video-dehazing experiments. The same workflow can be applied to reproduction, ablation studies and other computational research tasks supported by the target repository.

## Quick start

### Prerequisites

Node.js 22 or newer, npm, Git, authenticated Tirion CLI, and an Omega planning provider (Codex OAuth or an appropriate Claude route). GPU experiments additionally require a working target-repository environment, such as CUDA-enabled PyTorch on NVIDIA hardware.

```powershell
git clone https://github.com/Rushilz98/Night-Shift.git
cd Night-Shift
npm install
npm --prefix web install
```

Export the required variables from `.env.example` into your shell. The project does not automatically load `.env` files.

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Optional Claude route |
| `OPENAI_API_KEY` / `TIRION_OPENAI_KEY` | Optional worker credentials |
| `HYPO_UI_API_PORT` | API port; default 4177 |
| `HYPO_MAX_WALL_CLOCK_MINUTES` | Auto-mode time budget; default 480 |

Run in separate terminals:

```powershell
npm run ui:api
```

```powershell
npm run ui:dev
```

Open [localhost:3000](http://127.0.0.1:3000). Select the target project, choose an approval mode and submit the objective. The streaming API defaults to port 4177.

### Reports and decisions

```powershell
npm run hypo -- report --dir "<PATH_TO_RUN_DIR>" --out reports
npm run hypo -- decisions --dir "<PATH_TO_RUN_DIR>"
npm run hypo -- approve <decisionId> --note "Approved direction" --dir "<PATH_TO_RUN_DIR>"
```

### Tirion IDE via MCP

Register the two stdio servers using [the MCP setup guide](docs/TIRION_MCP.md) and `tirion-settings.example.toml`.

```powershell
npx tsc -p tsconfig.json --noEmit false --outDir dist
npm run mcp
# In another terminal, if needed:
npm run mcp:research
```

`project-hypo` exposes research execution, status, decisions, knowledge and reports. `hypo-research` exposes literature and document tools, downloads and local retrieval.

## Repository map

| Path | Responsibility |
|---|---|
| `src/engine/`, `src/swarm/` | Supervision, planning, DAG execution, checkpointing |
| `src/workers/` | Tirion integration, write policy, worktrees |
| `src/knowledge/`, `src/pareto/` | Research memory and trade-offs |
| `src/mcp/`, `src/ui/` | MCP and streaming HTTP interfaces |
| `src/reporting/`, `src/logging/` | Reports and append-only events |
| `src/schemas/`, `src/benchmarks/` | Contracts and deterministic test target |
| `web/` | Next.js cockpit |
| `omega/`, `.omega/`, `omega.*.json` | Omega integration and portable specifications |
| `tests/`, `docs/`, `runs/`, `reports/` | Verification, documentation and artifacts |

## Verification and operating boundaries

```powershell
npm run typecheck
npm --prefix web run typecheck
npm test
omega validate --spec omega.agent.json --json
omega workflow validate omega.workflow.json --json
omega framework check .omega/framework/project-hypo/omega.framework.json --json
```

Review [AGENTS.md](AGENTS.md) and `.omega/first-run.json` before a new deployment. The documented first-run posture includes unresolved credential, sandbox and release-proof checks. A Git worktree or single-writer lock is not a security sandbox. Auto mode is not unrestricted permission, and protected-path checks are not proof against all leakage. Use trusted target repositories and explicit execution permissions.

No test-pass count, production security certification, six-hour run duration or SOTA improvement is asserted by this README. Inspect actual run evidence and validation output before making those claims.

## Credits and license

Built for [WeMakeDevs Nightshift](https://www.wemakedevs.org/hackathons/nightshift). Omega and Codex OAuth support orchestration; Tirion supports coding and auditing; Claude is an optional planning route; Google Antigravity assisted development. See [vision](docs/vision.md), [architecture](ARCHITECTURE.md) and [MCP integration](docs/TIRION_MCP.md).

Licensed under [Apache-2.0](LICENSE).
