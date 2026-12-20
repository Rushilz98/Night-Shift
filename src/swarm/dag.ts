import type { ResearchObjective } from "../schemas/index.js";
import type {
  SpawnedAgentSpec,
  SwarmAgentResult,
  SwarmAgentStatus,
  SwarmLimits,
} from "./schema.js";

export interface ValidatedDag {
  topologicalOrder: string[];
  rootAgentIds: string[];
}

const FAILURE_STATUSES = new Set<SwarmAgentStatus>([
  "failed",
  "blocked_policy",
  "skipped_upstream_failed",
  "revoked",
  "timed_out",
]);

/**
 * Validates a dynamically generated swarm DAG before launching any agent:
 * - enforces maxAgentsPerCycle cap
 * - rejects duplicate IDs, self-dependencies, unknown dependency references
 * - detects cycles using Kahn's topological sort
 */
export function validateSwarmDag(
  agents: SpawnedAgentSpec[],
  limits: SwarmLimits,
): ValidatedDag {
  if (agents.length === 0) {
    throw new Error("SwarmPlan must contain at least one spawned agent.");
  }
  if (agents.length > limits.maxAgentsPerCycle) {
    throw new Error(
      `SwarmPlan spawned ${agents.length} agents, exceeding maxAgentsPerCycle=${limits.maxAgentsPerCycle}.`,
    );
  }

  const byId = new Map<string, SpawnedAgentSpec>();
  for (const agent of agents) {
    if (byId.has(agent.id)) {
      throw new Error(`Duplicate spawned agent id: "${agent.id}"`);
    }
    byId.set(agent.id, agent);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const agent of agents) {
    inDegree.set(agent.id, 0);
    dependents.set(agent.id, []);
  }

  for (const agent of agents) {
    const uniqueDeps = new Set(agent.dependsOn);
    for (const depId of uniqueDeps) {
      if (depId === agent.id) {
        throw new Error(`Agent "${agent.id}" cannot depend on itself.`);
      }
      if (!byId.has(depId)) {
        throw new Error(`Agent "${agent.id}" references unknown dependency "${depId}".`);
      }
      inDegree.set(agent.id, (inDegree.get(agent.id) ?? 0) + 1);
      dependents.get(depId)!.push(agent.id);
    }
  }

  const rootAgentIds = agents
    .filter((agent) => (inDegree.get(agent.id) ?? 0) === 0)
    .map((agent) => agent.id);

  const queue = [...rootAgentIds];
  const topologicalOrder: string[] = [];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    topologicalOrder.push(currentId);
    for (const nextId of dependents.get(currentId) ?? []) {
      const nextDegree = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDegree);
      if (nextDegree === 0) {
        queue.push(nextId);
      }
    }
  }

  if (topologicalOrder.length !== agents.length) {
    const stuck = agents
      .filter((agent) => !topologicalOrder.includes(agent.id))
      .map((agent) => agent.id);
    throw new Error(`Swarm DAG contains a dependency cycle involving: ${stuck.join(", ")}`);
  }

  return { topologicalOrder, rootAgentIds };
}

/**
 * Returns pending agents whose every upstream dependency has succeeded.
 */
export function getReadyAgents(
  agents: SpawnedAgentSpec[],
  statuses: Record<string, SwarmAgentStatus>,
): SpawnedAgentSpec[] {
  return agents.filter((agent) => {
    if ((statuses[agent.id] ?? "pending") !== "pending") {
      return false;
    }
    return agent.dependsOn.every((depId) => statuses[depId] === "succeeded");
  });
}

/**
 * Returns pending agents blocked because at least one upstream dependency failed,
 * timed out, was blocked by policy, or was itself skipped.
 */
export function getBlockedByFailure(
  agents: SpawnedAgentSpec[],
  statuses: Record<string, SwarmAgentStatus>,
): Array<{ agent: SpawnedAgentSpec; failedDeps: string[] }> {
  const blocked: Array<{ agent: SpawnedAgentSpec; failedDeps: string[] }> = [];
  for (const agent of agents) {
    if ((statuses[agent.id] ?? "pending") !== "pending") {
      continue;
    }
    const failedDeps = agent.dependsOn.filter((depId) => {
      const status = statuses[depId];
      return status !== undefined && FAILURE_STATUSES.has(status);
    });
    if (failedDeps.length > 0) {
      blocked.push({ agent, failedDeps });
    }
  }
  return blocked;
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxChars - 24))}\n... [truncated for budget]`;
}

/**
 * Builds an LLM-optimized execution prompt for a dynamically spawned specialist sub-agent.
 * Automatically injects bounded structured results from every upstream `dependsOn` agent,
 * plus explicit stop conditions, safety boundaries, and output contract.
 */
export function buildSpawnedAgentPrompt(
  agent: SpawnedAgentSpec,
  upstreamResults: SwarmAgentResult[],
  objective: ResearchObjective,
  maxUpstreamContextChars: number,
): string {
  const sections: string[] = [
    `# Specialist Task: ${agent.role} (${agent.id})`,
    "## Context",
    `Primary research objective: ${objective.title}`,
    objective.description,
    "",
    "<assignment>",
    `Mission: ${agent.objective}`,
    `Expected deliverable type: ${agent.expectedOutputKind}`,
    `Execution mode: ${agent.mode} (backend: ${agent.backend})`,
    "",
    "Instructions:",
    agent.taskPrompt,
    "</assignment>",
    "",
    "<acceptance_criteria>",
    ...agent.successCriteria.map((criterion) => `- ${criterion}`),
    "</acceptance_criteria>",
    "",
    "<stop_conditions>",
    agent.stopCondition
      ? `- ${agent.stopCondition}`
      : "- Stop immediately if required inputs, data, or permissions are missing instead of guessing.",
    "- Stop if completing the task would require editing a protected path or changing the scientific objective; report the blocker in uncertainties and recommendedNextSteps.",
    "- Do NOT spawn sub-agents yourself. Return findings to the Orchestrator so it manages lifecycle and parallelism.",
    "</stop_conditions>",
  ];

  if (agent.inputArtifacts.length > 0) {
    sections.push("", "<input_artifacts>", ...agent.inputArtifacts.map((a) => `- ${a}`), "</input_artifacts>");
  }

  if (upstreamResults.length > 0) {
    sections.push("", "<upstream_results>");
    for (const up of upstreamResults) {
      const block = JSON.stringify(
        {
          agentId: up.agentId,
          role: up.role,
          evidenceStatus: up.evidenceStatus,
          confidence: up.confidence,
          summary: up.summary,
          keyFindings: up.keyFindings,
          artifacts: up.artifacts,
          changedFiles: up.changedFiles,
          uncertainties: up.uncertainties,
          recommendedNextSteps: up.recommendedNextSteps,
        },
        null,
        2,
      );
      sections.push(
        `### Upstream [${up.agentId}] ${up.role} (${up.backend})`,
        truncateText(block, maxUpstreamContextChars),
      );
    }
    sections.push("</upstream_results>");
  }

  sections.push(
    "",
    "<constraints>",
    `- Protected paths (read-only, never modify): ${objective.protectedPaths.join(", ")}`,
    "- Separate measured/verified facts from hypotheses, assumptions, and uncertainty.",
    "- Never output credentials, API keys, tokens, or private data.",
    "- Be concise and high-signal; cite specific evidence for every claim.",
    "</constraints>",
    "",
    "## Output Format",
    "Include a single ```json ... ``` block matching this schema (our parser extracts it automatically):",
    "```json",
    '{"summary":"concise conclusion","keyFindings":["evidence-backed item"],"evidenceStatus":"verified|hypothesis|assumption|inconclusive","artifacts":["file or ref"],"uncertainties":["open question or blocker"],"recommendedNextSteps":["concrete next action"],"confidence":0.0}',
    "```",
  );

  return sections.join("\n");
}
