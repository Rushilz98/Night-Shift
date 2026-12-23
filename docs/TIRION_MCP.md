# HypnosAI × Tirion MCP

![MCP](https://img.shields.io/badge/Protocol-MCP-8B5CF6?style=flat-square)
![Tirion](https://img.shields.io/badge/Coding_Engine-Tirion-00B4D8?style=flat-square)
![Omega](https://img.shields.io/badge/Orchestration-Omega-7C3AED?style=flat-square)
![Transport](https://img.shields.io/badge/Transport-stdio-16A34A?style=flat-square)
![Human in the Loop](https://img.shields.io/badge/Human--in--the--Loop-Supported-F59E0B?style=flat-square)

> **Your autonomous research laboratory, directly inside your IDE.**

HypnosAI brings long-running autonomous computational research into your existing development workflow through the **Model Context Protocol (MCP)**.

While the custom Web Cockpit provides a dedicated visual research experience, the MCP integration allows researchers to launch, monitor, steer and review entire autonomous research sessions directly from Tirion IDE using natural language.

No context switching. No separate orchestration scripts. No manual coordination of individual research agents.

Describe your research objective, provide your project directory, and let HypnosAI coordinate the experimental lifecycle through Omega and headless Tirion workers.

---

## Why MCP?

Research should begin with a scientific question, not infrastructure configuration.

HypnosAI exposes its research orchestration and knowledge capabilities as MCP tools, allowing Tirion to become a conversational interface to an autonomous research system.

| Conventional research workflow | With HypnosAI MCP |
|---|---|
| Manually design experimental pipelines | Describe a research objective |
| Write and modify experiment code | Delegate implementation to headless Tirion workers |
| Coordinate multiple experiments | Omega dynamically orchestrates specialist agents |
| Monitor terminal logs | Request research status conversationally |
| Manually investigate failures | Delegate debugging and evidence audits |
| Maintain experiment spreadsheets | Query persistent research memory |
| Compile results manually | Generate an interactive Morning Report |
| Switch between multiple applications | Operate directly from Tirion IDE |

The MCP interface complements the Web Cockpit by offering a lightweight, developer-native way to interact with the same research orchestration system.

## One Research Engine. Two Interfaces.

```mermaid
flowchart TD
    U["Researcher"] --> W["HypnosAI Web Cockpit"]
    U --> I["Tirion IDE Chat"]

    W --> API["HTTP / SSE API"]
    I --> MCP["MCP Servers"]

    API --> O["Omega Research Orchestrator"]
    MCP --> O

    O --> T["Headless Tirion Workers"]
    T --> E["Research Experiments"]
    E --> K["Persistent Research Memory"]
    K --> O
    K --> R["Morning Report"]

    classDef user fill:#334155,stroke:#94a3b8,color:#fff
    classDef interface fill:#1d4ed8,stroke:#60a5fa,color:#fff
    classDef orchestration fill:#6d28d9,stroke:#a78bfa,color:#fff
    classDef worker fill:#0e7490,stroke:#22d3ee,color:#fff
    classDef memory fill:#047857,stroke:#34d399,color:#fff

    class U user
    class W,I,API,MCP interface
    class O orchestration
    class T,E worker
    class K,R memory
```

Both interfaces connect researchers to the same underlying orchestration and knowledge capabilities.

Choose the Web Cockpit for visual monitoring and interactive research exploration, or MCP for conversational control directly within Tirion.

## Dual MCP Server Architecture

HypnosAI exposes two complementary stdio MCP servers.

| Server | Entrypoint | Responsibility |
|---|---|---|
| `project-hypo` | `dist/src/mcp/server.js` | Research orchestration, execution control, approvals, persistent knowledge and reporting |
| `hypo-research` | `src/mcp/research-tools.ts` | Literature discovery, document understanding, information retrieval and local research indexing |

### Research Orchestration Server

The `project-hypo` server connects Tirion Chat to Omega's `DynamicSwarmOrchestrator`.

It provides access to:

- Autonomous research session creation and resumption.
- Dynamic specialist-agent orchestration.
- Delegation to headless Tirion coding workers.
- Research progress and execution monitoring.
- Human-in-the-loop decision management.
- Persistent experimental knowledge.
- Interactive Morning Report generation.

### Research Intelligence Server

The `hypo-research` server provides research-oriented information retrieval tools.

Its capabilities include:

- Web search and URL reading.
- arXiv literature discovery.
- PDF text extraction.
- Research resource downloads.
- Offline SQLite-based RAG indexing and retrieval.

Together, these servers expose both the **research execution system** and the **research knowledge system** through a standard tool interface.

---

## How It Works

```mermaid
flowchart TD
    A["Natural Language Research Objective"]
    B["Tirion IDE"]
    C["HypnosAI MCP"]
    D["Omega Dynamic Swarm"]
    E["Parallel Read-Only Audits"]
    F["Headless Tirion Builders"]
    G["Policy and Evaluation Gates"]
    H["Experiments and Evidence"]
    I["Research Memory"]
    J{"Continue Research?"}
    K["Morning Report"]

    A --> B --> C --> D
    D --> E
    D --> F
    E --> G
    F --> G
    G --> H --> I --> J
    J -->|Next cycle| D
    J -->|Complete| K

    classDef input fill:#1d4ed8,stroke:#60a5fa,color:#fff
    classDef omega fill:#6d28d9,stroke:#a78bfa,color:#fff
    classDef tirion fill:#0e7490,stroke:#22d3ee,color:#fff
    classDef gate fill:#b45309,stroke:#fbbf24,color:#fff
    classDef output fill:#047857,stroke:#34d399,color:#fff

    class A,B,C input
    class D,J omega
    class E,F tirion
    class G gate
    class H,I,K output
```

Tirion serves two distinct roles within this architecture:

**Tirion IDE is the conversational control interface.** Researchers communicate objectives, inspect progress and resolve decisions through chat.

**Headless Tirion workers are the implementation engine.** Omega delegates code generation, experimental modifications, debugging, testing and auditing to specialised Tirion workers.

This separation allows the interactive IDE session to remain the researcher's control surface while autonomous workers perform the experimental work.

Omega coordinates the research cycles, dynamically constructs agent DAGs, evaluates accumulated evidence and determines subsequent actions.

## Quick Start

### 1. Prerequisites

Ensure that the following are available:

- Node.js 22 or newer.
- Tirion CLI installed and authenticated.
- Configured Omega planning backend.
- HypnosAI repository cloned locally.
- Appropriate Python, PyTorch and GPU dependencies for your target research project.

### 2. Install and Compile

From the HypnosAI repository root:

```powershell
npm install
npx tsc -p tsconfig.json --noEmit false --outDir dist
```

### 3. Register HypnosAI with Tirion

Copy `tirion-settings.example.toml` to `tirion-settings.toml` and replace the path placeholder with the absolute path to your local HypnosAI checkout.

Alternatively, register the orchestration server directly using the Tirion CLI:

```powershell
tirion mcp add project-hypo --shared --transport stdio --command node --arg dist/src/mcp/server.js --cwd "<HYPNOSAI_PATH>" --permission-default ask --request-timeout-ms 300000
```

Verify the connection:

```powershell
tirion mcp test project-hypo
```

The research intelligence server can also be launched through the repository's provided command:

```powershell
npm run mcp:research
```

For IDE-managed research-server registration, use the corresponding configuration in the repository's Tirion settings template.

Once configured, HypnosAI's MCP tools become available to Tirion Chat.

---

## Available Research Tools

| MCP Tool | Capability |
|---|---|
| `hypo_start_or_resume` | Launch a new autonomous research session or resume an existing one. |
| `hypo_status` | Inspect the current cycle, spawned agents, token usage, pending decisions and recent execution events. |
| `hypo_decisions` | Retrieve pending and resolved human-in-the-loop decisions. |
| `hypo_resolve_decision` | Approve, reject or redirect a research decision. |
| `hypo_query_knowledge` | Query the Research Journal, Evolution Matrix, Hypothesis Graph or Pareto frontier. |
| `hypo_report` | Generate the standalone HTML and Markdown Morning Reports. |

These tools expose the research lifecycle without requiring researchers to manually interact with Omega's internal orchestration APIs.

## Your First Autonomous Research Session

Open Tirion Chat and provide a research objective such as:

```text
Use HypnosAI to investigate improvements to my existing
image dehazing architecture.

Explore temporal feature fusion, knowledge distillation,
custom composite loss functions and lightweight architectural
modifications.

Use my existing repository and available GPU resources.

Preserve the original baseline and evaluation protocol.
Record all experiments, failures, hypotheses and measured results.

Continue autonomously within the configured compute budget
and generate a Morning Report when finished.
```

HypnosAI can then coordinate the research session through its MCP tools, subject to the configured execution permissions, approval mode and available resources.

### Monitor Research Conversationally

Instead of manually inspecting individual worker processes, ask Tirion:

| Example request | MCP capability |
|---|---|
| What are the agents currently working on? | Research status |
| Which experiments have completed? | Evolution Matrix |
| Why did the previous experiment fail? | Research Journal |
| What hypothesis is being investigated next? | Hypothesis Graph |
| Which models offer the best accuracy-efficiency trade-off? | Pareto frontier |
| Are there any decisions requiring my approval? | Decision management |
| Generate my final research report. | Morning Report |

---

## Human-in-the-Loop Research

Autonomy should not eliminate scientific judgement.

HypnosAI supports configurable approval modes, allowing researchers to determine how independently the system operates.

```mermaid
flowchart LR
    O["Omega"] --> D{"Research Decision"}
    D -->|Approval required| H["Tirion Chat"]
    H --> U["Researcher"]
    U -->|Approve / Reject / Steer| M["Decision Memory"]
    M --> O
    D -->|Permitted action| T["Tirion Worker"]

    classDef brain fill:#6d28d9,stroke:#a78bfa,color:#fff
    classDef decision fill:#b45309,stroke:#fbbf24,color:#fff
    classDef human fill:#1d4ed8,stroke:#60a5fa,color:#fff
    classDef execution fill:#047857,stroke:#34d399,color:#fff

    class O brain
    class D decision
    class H,U human
    class M,T execution
```

| Mode | Behaviour |
|---|---|
| **Read-only** | Investigate and analyse without authorising target repository modifications. |
| **Manual** | Surface decisions requiring researcher approval before proceeding. |
| **Auto** | Continue permitted research operations autonomously within configured constraints. |

Resolved decisions are persisted so the research workflow can retain previously established preferences and avoid unnecessarily repeating approval requests.

## Research That Remembers

MCP is not limited to launching experiments. It also provides access to HypnosAI's persistent scientific knowledge.

| Knowledge System | What It Preserves |
|---|---|
| **Research Journal** | Chronological research activity, observations and findings |
| **Evolution Matrix** | Structured experimental configurations and results |
| **Hypothesis Graph** | Relationships between research hypotheses and experimental evidence |
| **Pareto Frontier** | Multi-objective performance and efficiency trade-offs |
| **Local RAG Index** | Indexed research documents and retrievable knowledge |
| **Decision Memory** | Previously resolved human-in-the-loop decisions |

This enables researchers to interrogate previous research sessions and continue investigating unresolved scientific questions rather than repeatedly starting from scratch.

## Execution Safety and Reliability

MCP-triggered research sessions use HypnosAI's underlying execution safeguards:

- Dynamic DAG validation and dependency tracking.
- Shared-workspace single-writer locking.
- Optional isolated Git worktrees.
- Protected evaluation and dataset-split paths.
- Policy and evaluation gates.
- Append-only execution logging.
- Persistent checkpoints and resume support.
- Configurable human approval boundaries.
- Optional SonarQube quality-gate integration point.

These mechanisms provide structured control over autonomous research execution. They should not be interpreted as a complete security sandbox for arbitrary untrusted code.

## From Research Objective to Morning Report

At the end of a research session, request:

```text
Generate the Morning Report for this research session.

Summarise the experiments, measured results, failed hypotheses,
architectural changes, remaining limitations and recommended
next research directions.

Provide the generated HTML and Markdown report paths.
```

HypnosAI generates:

| Artifact | Description |
|---|---|
| `morning-report.html` | Standalone interactive research report with timelines, experiment comparisons, agent DAGs and searchable execution history |
| `morning-report.md` | Portable Markdown research summary |
| `night-shift.log` | Append-only execution audit trail |

The HTML report can be opened independently of the IDE, making research findings easier to inspect and share.

---

## Recommended Tirion Operating Prompt

For consistent MCP-driven research sessions, use the following instructions in Tirion Chat:

```text
For HypnosAI research objectives, use the project-hypo MCP
tools rather than directly editing the target repository.

Omega must own research orchestration and delegate implementation
to headless Tirion workers.

1. Call hypo_start_or_resume with the research objective
   and target project directory.

2. Inspect research progress using hypo_status.

3. If pending decisions exist, present them to me and obtain
   approval before resolving them through hypo_resolve_decision.

4. Query persistent research knowledge when investigating
   previous experiments, hypotheses or scientific findings.

5. Generate the final Morning Report using hypo_report.

Preserve experimental evidence and distinguish measured results
from proposed hypotheses. Never fabricate scientific findings.
```

## Built for Researchers. Integrated for Developers.

HypnosAI's MCP architecture makes autonomous research accessible through the environment developers already use.

The Web Cockpit offers a dedicated visual research experience. Tirion MCP offers a conversational, IDE-native experience. Omega and headless Tirion workers power the autonomous research workflow behind both.

**Start with a research question. Let HypnosAI coordinate the experiments. Return to evidence, findings and new research directions.**

---

[Main README](../README.md) · [System Architecture](../ARCHITECTURE.md) · [Project Vision](vision.md) · [Apache 2.0 License](../LICENSE)
