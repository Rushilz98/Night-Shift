# Using Project-Hypo from Tirion IDE via MCP

Project-Hypo exposes two stdio MCP servers:

| Server | Entrypoint | Purpose |
|---|---|---|
| `project-hypo` | `dist/src/mcp/server.js` (`npm run mcp`) | Orchestrates Omega's `DynamicSwarmOrchestrator`, delegates code edits to headless isolated Tirion workers, manages HITL approvals, queries knowledge stores, and generates Morning Reports. |
| `hypo-research` | `src/mcp/research-tools.ts` (`npm run mcp:research`) | Exposes web search, URL reading, PDF text extraction, arXiv search, downloads, and offline SQLite RAG indexing/retrieval. |

Control flow:

```text
You (Tirion IDE Chat + Approvals)
  -> MCP tool calls (`hypo_*`)
  -> Omega `DynamicSwarmOrchestrator` (planning, DAG, knowledge, policy gate)
  -> Ephemeral headless `TirionWorker` (Recipe 52, isolated git worktree)
  -> Policy Gate (+ optional SonarQube quality gate seam)
  -> Morning Report (`morning-report.md` + `morning-report.html`)
```

## 1. Compile the MCP Server

```powershell
npx tsc -p tsconfig.json --noEmit false --outDir dist
```

## 2. Register in Tirion

Copy `tirion-settings.example.toml` to `tirion-settings.toml` and replace `<ABSOLUTE_PATH_TO_PROJECT_HYPO>` with your local checkout path, or register via CLI:

```powershell
tirion mcp add project-hypo --shared --transport stdio --command node --arg dist/src/mcp/server.js --cwd "<PROJECT_HYPO_PATH>" --permission-default ask --request-timeout-ms 300000
tirion mcp test project-hypo
```

## 3. Exposed `project-hypo` Tools

| Tool | Purpose |
|---|---|
| `hypo_start_or_resume` | Starts or resumes Omega's `DynamicSwarmOrchestrator` and returns pending approvals and report paths. |
| `hypo_status` | Live snapshot of current cycle, spawned agents, token counts, pending decisions, and recent `night-shift.log` events. |
| `hypo_decisions` | Lists pending and resolved HITL `DecisionRequest`s raised by Omega. |
| `hypo_resolve_decision` | Approves, rejects, or steers a pending decision after asking the user. |
| `hypo_query_knowledge` | Queries `ResearchJournal`, `EvolutionMatrix`, `HypothesisGraph`, or the Pareto frontier. |
| `hypo_report` | Generates and returns `morning-report.md` and interactive `morning-report.html` paths. |

## 4. Starter Prompt for Tirion Chat

```text
For Project-Hypo research objectives, do NOT edit target repo files directly.
Use the `project-hypo` MCP tools so Omega owns orchestration and spawns ephemeral Tirion workers for code edits:
1. Call `hypo_start_or_resume` with the objective and target folder.
2. If any `pendingDecisions` exist, show them to me and ask before calling `hypo_resolve_decision`.
3. When done, call `hypo_report` and show me the final summary and report paths.
```
