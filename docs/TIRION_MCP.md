# Using Project-Hypo from Tirion IDE via MCP (`project-hypo`)

Control flow (strictly preserves the hackathon **BEST** tier):

```text
You (Tirion IDE Chat + Approvals)
  -> MCP tool calls (`hypo_*`)
  -> Omega `DynamicSwarmOrchestrator` (planning, DAG, knowledge, policy gate)
  -> Ephemeral headless `TirionWorker` (Recipe 52, isolated git worktree)
  -> Policy Gate (+ future SonarQube seam)
  -> Final Morning Report (Markdown + HTML) returned straight to Tirion chat
```

## 1. Build the MCP server

```powershell
npm run build:studio
```

## 2. Register it in Tirion

```powershell
tirion mcp add project-hypo --shared --transport stdio --command node --arg dist/src/mcp/server.js --cwd "C:\Users\rushi\Documents\Night-sfit\Project-Hypo" --permission-default ask --request-timeout-ms 300000
```

Test the handshake & tool discovery:

```powershell
tirion mcp test project-hypo
```

## 3. Exposed Tools

| Tool | Purpose |
|---|---|
| `hypo_start_or_resume` | Starts or resumes Omega's `DynamicSwarmOrchestrator` (default target: `tmp/fake-repo`), delegates code edits to ephemeral isolated Tirion workers (Recipe 52), returns pending approvals and report paths. |
| `hypo_status` | Live snapshot of current cycle, every dynamically spawned agent, token counts, pending decisions, and recent `night-shift.log` events. |
| `hypo_decisions` | Lists pending/resolved HITL `DecisionRequest`s raised by Omega. |
| `hypo_resolve_decision` | Approves, rejects, or steers a pending decision after asking the user in Tirion chat. |
| `hypo_query_knowledge` | Queries `ResearchJournal`, `EvolutionMatrix`, `HypothesisGraph`, or Pareto frontier. |
| `hypo_report` | Generates and returns the final Markdown Morning Report + interactive HTML path. |

## 4. Starter Prompt for Tirion Chat

```text
For Project-Hypo research objectives, do NOT edit target repo files directly.
Use the `project-hypo` MCP tools so Omega owns orchestration and spawns ephemeral isolated Tirion workers for code edits:
1. Call `hypo_start_or_resume` with the objective (default target: tmp/fake-repo).
2. If any `pendingDecisions` exist, show them to me and ask before calling `hypo_resolve_decision`.
3. When done, call `hypo_report` and show me the final summary and report paths.
```

> Later, when adding SonarQube, register it alongside with `tirion mcp add sonarqube --user --sonarqube-connection <name>` and wire the quality gate into `evaluatePatchPolicy`.
