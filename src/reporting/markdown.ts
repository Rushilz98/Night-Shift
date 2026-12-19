import { readMetricValue } from "../pareto/frontier.js";
import type { MorningReportData } from "./data-loader.js";

/**
 * Renders a concise, plain-language executive Morning Report (`reports/morning-report.md`)
 * separating verified evidence from hypotheses, assumptions, and open uncertainty.
 */
export function renderMorningReportMarkdown(data: MorningReportData): string {
  const s = data.stats;
  const lines: string[] = [
    `# ${data.title}`,
    "",
    `> **Run:** \`${s.runId}\` · **Status:** \`${s.status}\` · **Duration:** ${s.durationMinutes} min · **Generated:** ${data.generatedAt}`,
    "",
    "## Executive Summary",
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Dynamic swarm cycles completed | **${s.cyclesCompleted}** |`,
    `| Sub-agents spawned | **${s.totalAgentsSpawned}** (${s.agentsSucceeded} succeeded, ${s.agentsFailed} failed, ${s.agentsSkipped} skipped, ${s.agentsRevoked} revoked, ${s.agentsBlockedPolicy} blocked) |`,
    `| Verified experiment iterations | **${s.matrixIterations}** (${data.pareto?.frontier.length ?? 0} on Pareto frontier) |`,
    `| Research journal entries | **${s.journalEntries}** |`,
    `| Pending researcher decisions | **${s.pendingDecisions}** |`,
    `| LLM tokens used / saved | **${s.totalTokensUsed.toLocaleString()}** / **${s.totalTokensSaved.toLocaleString()}** |`,
    "",
  ];

  // Researcher Decisions (highest urgency first)
  const pending = data.decisions.filter((d) => d.status === "pending");
  lines.push("## Decisions Needed From You", "");
  if (pending.length === 0) {
    lines.push("No blocking decisions waiting.", "");
  } else {
    for (const dec of pending) {
      lines.push(
        `### [${dec.id}] ${dec.title}`,
        `- **Reason:** \`${dec.reason}\``,
        `- **Summary:** ${dec.summary}`,
        `- **Options:** ${dec.options.map((o, i) => `${i + 1}. ${o}`).join(" | ")}`,
        dec.recommendation ? `- **Recommendation:** ${dec.recommendation}` : "",
        dec.impactIfDeferred ? `- **If deferred:** ${dec.impactIfDeferred}` : "",
        `- **Approve/steer:** \`npm run hypo -- approve ${dec.id} --note "..."\``,
        "",
      );
    }
  }

  // Dynamic Swarm Cycles
  if (data.swarmCheckpoint && data.swarmCheckpoint.cycles.length > 0) {
    lines.push("## Dynamic Agent Swarm Activity", "");
    for (const cycle of data.swarmCheckpoint.cycles) {
      lines.push(
        `### Cycle ${cycle.cycle}`,
        "",
        `**Orchestrator reasoning:** ${cycle.plan.reasoningSummary}`,
        "",
        "| Agent ID | Role | Backend / Mode | Depends On | Status | Duration | Tokens |",
        "|---|---|---|---|---|---|---|",
      );
      for (const agent of cycle.plan.agents) {
        const res = cycle.agentResults[agent.id];
        const status = cycle.agentStatuses[agent.id] ?? "pending";
        const deps = agent.dependsOn.length > 0 ? agent.dependsOn.join(", ") : "*(parallel root)*";
        const dur = res ? `${Math.round(res.durationMs)} ms` : "—";
        const tok = res ? res.tokensUsed.toLocaleString() : "—";
        lines.push(
          `| \`${agent.id}\` | ${agent.role} | \`${agent.backend}/${agent.mode}\` | ${deps} | \`${status}\` | ${dur} | ${tok} |`,
        );
      }
      lines.push("");

      if (cycle.reflection) {
        lines.push(
          `**Post-cycle review:** \`${cycle.reflection.action}\` — ${cycle.reflection.summary}`,
          "",
        );
        if (cycle.reflection.prosAndCons.pros.length > 0 || cycle.reflection.prosAndCons.cons.length > 0) {
          lines.push("**Pros & Cons:**");
          for (const p of cycle.reflection.prosAndCons.pros) lines.push(`- **PRO:** ${p}`);
          for (const c of cycle.reflection.prosAndCons.cons) lines.push(`- **CON:** ${c}`);
          for (const r of cycle.reflection.prosAndCons.risks) lines.push(`- **RISK:** ${r}`);
          lines.push("");
        }
        if (cycle.reflection.revokeAgentIds.length > 0) {
          lines.push(
            `**Revoked agents:** ${cycle.reflection.revokeAgentIds.map((id) => `\`${id}\``).join(", ")}`,
            "",
          );
        }
      }

      lines.push("<details><summary>Inspect auto-authored prompts</summary>", "");
      for (const agent of cycle.plan.agents) {
        lines.push(
          `#### \`${agent.id}\` — ${agent.role}`,
          "```text",
          agent.taskPrompt,
          "```",
          agent.stopCondition ? `Stop condition: ${agent.stopCondition}` : "",
          "",
        );
      }
      lines.push("</details>", "");
    }
  }

  // Evidence vs Uncertainty separation
  lines.push("## Verified Findings vs Open Uncertainties", "", "### Verified Findings");
  if (data.verifiedFindings.length === 0) {
    lines.push("- No verified findings recorded yet.");
  } else {
    for (const item of data.verifiedFindings) {
      lines.push(`- ${item}`);
    }
  }
  lines.push("", "### Open Uncertainties & Limitations");
  if (data.openUncertainties.length === 0) {
    lines.push("- None flagged.");
  } else {
    for (const item of data.openUncertainties) {
      lines.push(`- ${item}`);
    }
  }
  lines.push("");

  // Pareto & Matrix
  if (data.matrixRows.length > 0) {
    const frontierIds = new Set(data.pareto?.frontier.map((r) => r.iterationId) ?? []);
    lines.push("## Evolution Matrix & Pareto Frontier", "");
    const metricHeaders = data.paretoObjectives.map((m) => m.label);
    lines.push(
      `| Iteration | Label | Frontier | Verification | Seed | Hardware | ${metricHeaders.join(" | ")} |`,
      `|---|---|---|---|---|---|${metricHeaders.map(() => "---").join("|")}|`,
    );
    for (const row of data.matrixRows) {
      const values = data.paretoObjectives.map((m) => {
        const val = readMetricValue(row.metrics, m.key);
        return val === undefined ? "—" : String(Number(val.toFixed(4)));
      });
      lines.push(
        `| \`${row.iterationId}\` | ${row.label} | ${frontierIds.has(row.iterationId) ? "**Pareto**" : "dominated"} | \`${row.verificationStatus}\` | ${row.seed} | ${row.hardware.device} | ${values.join(" | ")} |`,
      );
    }
    lines.push("");
  }

  // Rejected & Inconclusive Directions
  if (data.rejectedLessons.length > 0) {
    lines.push("## Rejected / Inconclusive Directions (Do Not Repeat Blindly)", "");
    for (const lesson of data.rejectedLessons) {
      lines.push(`- ${lesson}`);
    }
    lines.push("");
  }

  return lines.filter((line) => line !== undefined).join("\n").replaceAll(/\n{3,}/g, "\n\n");
}
