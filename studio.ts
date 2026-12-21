import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SkillRegistry, type AgentSpec } from "@future-agi/omega-core";
import {
  agentStep,
  approvalStep,
  createOmega,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  workflowEdge,
  type OmegaAppOptions,
} from "@future-agi/omega-core/framework";
import { scaffoldSkills } from "./skills.js";
import { scaffoldTools } from "./tools.js";
import { createProjectHypoTools } from "./src/studio/tools.js";
import { createAuthBrainProvider } from "./src/studio/auth-provider.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const agentJsonPath = existsSync(join(moduleDir, "omega.agent.json"))
  ? join(moduleDir, "omega.agent.json")
  : join(moduleDir, "..", "omega.agent.json");
const agentJson = JSON.parse(readFileSync(agentJsonPath, "utf8")) as AgentSpec;

const hypoTools = createProjectHypoTools();
const allTools = [...scaffoldTools, ...hypoTools];

const delegateToTirionTool = hypoTools.find((t) => t.name === "delegate_to_tirion")!;
const evaluatePatchPolicyTool = hypoTools.find((t) => t.name === "evaluate_patch_policy")!;
const recordResearchEntryTool = hypoTools.find((t) => t.name === "record_research_entry")!;

/**
 * Portable Project-Hypo agent spec (with Omega as orchestrator and Tirion as delegated code worker).
 */
export const projectHypoAgent: AgentSpec = agentJson;

/**
 * Governed Project-Hypo Research Workflow rendered live in Omega Studio (`omega dev`).
 * Control flow:
 *   input -> plan_research -> approve_edit -> tirion_worker -> policy_gate -> record_knowledge -> final
 *   (`policy_gate` includes the `sonarGate: "deferred"` seam for future SonarQube integration.)
 */
export const projectHypoWorkflow = defineWorkflow({
  id: "project-hypo-workflow",
  name: "Project-Hypo Research Workflow",
  description:
    "Omega plans and governs every step; Tirion executes every code edit in an isolated git worktree (Recipe 52) after approval; policy_gate verifies protected paths & secrets (SonarQube seam ready).",
  steps: [
    inputStep("input", {
      label: "Research Input",
      description: "JSON input with { task, mode?, targetDir?, taskId? }.",
    }),
    agentStep("plan_research", projectHypoAgent, {
      label: "Plan Research (Omega)",
      description: "Omega formulates the research plan, hypothesis, and bounded Tirion task.",
      inline: true,
    }),
    approvalStep("approve_edit", {
      label: "Approve Tirion Edit",
      description: "Human-in-the-loop approval before Omega hands the code edit to Tirion.",
      approvalId: "approve_tirion_edit",
      reason: "Review the plan before delegating code changes to Tirion in an isolated git worktree.",
      required: true,
    }),
    toolStep("tirion_worker", delegateToTirionTool, {
      label: "Tirion Worker (Recipe 52)",
      description: "Hands the code change to Tirion inside an isolated git worktree.",
      failOnError: false,
      arguments: {
        task: "{{input.task}}",
        mode: "{{input.mode}}",
        taskId: "{{input.taskId}}",
        targetDir: "{{input.targetDir}}",
        keepWorktree: true,
      },
    }),
    toolStep("policy_gate", evaluatePatchPolicyTool, {
      label: "Policy Gate (+ SonarQube Slot)",
      description:
        "Validates protected paths, diff caps, and secret scans. SonarQube quality gate plugs in here later.",
      failOnError: false,
      arguments: {
        workspaceDir: "{{nodes.tirion_worker.output.worktreePath}}",
      },
    }),
    toolStep("record_knowledge", recordResearchEntryTool, {
      label: "Record Knowledge",
      description: "Appends experiment outcome and evidence status to ResearchJournal.",
      failOnError: false,
      arguments: {
        objectiveId: "studio-workflow",
        question: "{{input.task}}",
        results: "{{nodes.policy_gate.output}}",
        outcome: "observation",
        evidenceStatus: "verified",
        decisionTaken: "Pending human review/merge of isolated worktree branch.",
        addHypothesisNode: true,
      },
    }),
    outputStep("final", {
      label: "Final Output",
      description: "Returns Tirion diff receipt, policy gate result, and recorded journal entry.",
      inputFrom: "nodes.record_knowledge",
    }),
  ],
  edges: [
    workflowEdge("input", "plan_research"),
    workflowEdge("plan_research", "approve_edit"),
    workflowEdge("approve_edit", "tirion_worker"),
    workflowEdge("tirion_worker", "policy_gate"),
    workflowEdge("policy_gate", "record_knowledge"),
    workflowEdge("record_knowledge", "final"),
    workflowEdge("tirion_worker", "final", { kind: "error" }),
    workflowEdge("policy_gate", "final", { kind: "error" }),
  ],
  metadata: {
    source: "project-hypo/studio",
    agentId: "project-hypo",
    omegaOrchestrator: true,
    delegatedWorker: "tirion-gpt-6-luna",
    sonarGate: "deferred",
  },
});

/**
 * Factory hook consumed by `omega dev` Studio so workflow & agent runs execute with
 * Project-Hypo's real tools, skills, and Studio's injected checkpoint/approval handlers.
 */
const repoRoot = dirname(agentJsonPath);

export const app = (studio: OmegaAppOptions = {}) => {
  const skills = new SkillRegistry();
  for (const skill of scaffoldSkills) {
    skills.register(skill);
  }
  return createOmega({
    ...studio,
    providers: [createAuthBrainProvider({ id: projectHypoAgent.model, cwd: repoRoot })],
    tools: allTools,
    skills,
    agents: [projectHypoAgent],
  });
};
