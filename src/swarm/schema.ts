import { z } from "zod";
import { EvidenceStatusSchema } from "../schemas/index.js";

/**
 * Dynamic DAG Agent Swarm schemas for Project-Hypo (Phase 3.5).
 * Notice: `role` is intentionally open-ended free text (NO hardcoded role enum).
 * The Orchestrator invents whatever specialist roles and DAG topology each cycle requires.
 */

export const SwarmBackendSchema = z.enum(["omega-claude", "tirion-gpt"]);
export type SwarmBackend = z.infer<typeof SwarmBackendSchema>;

export const SwarmAgentModeSchema = z.enum(["ask", "plan", "build"]);
export type SwarmAgentMode = z.infer<typeof SwarmAgentModeSchema>;

export const SwarmOutputKindSchema = z.enum([
  "research_note",
  "cross_domain_proposal",
  "code_patch",
  "diagnosis",
  "critique",
  "synthesis",
  "experiment_spec",
]);
export type SwarmOutputKind = z.infer<typeof SwarmOutputKindSchema>;

export const SwarmAgentStatusSchema = z.enum([
  "pending",
  "running",
  "succeeded",
  "failed",
  "blocked_policy",
  "skipped_upstream_failed",
  "revoked",
  "timed_out",
]);
export type SwarmAgentStatus = z.infer<typeof SwarmAgentStatusSchema>;

export const ProsAndConsSchema = z.object({
  pros: z.array(z.string()).default([]),
  cons: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
});
export type ProsAndCons = z.infer<typeof ProsAndConsSchema>;

export const SwarmLimitsSchema = z.object({
  maxCycles: z.number().int().positive().default(5),
  maxAgentsPerCycle: z.number().int().positive().default(6),
  maxConcurrency: z.number().int().positive().default(3),
  maxTotalTokens: z.number().int().positive().optional(),
  maxUpstreamContextChars: z.number().int().positive().default(6000),
});
export type SwarmLimits = z.infer<typeof SwarmLimitsSchema>;
export type SwarmLimitsInput = z.input<typeof SwarmLimitsSchema>;

export const SpawnedAgentSpecSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1).optional(),
  role: z.string().min(1),
  objective: z.string().min(1),
  backend: SwarmBackendSchema,
  mode: SwarmAgentModeSchema.default("ask"),
  taskPrompt: z.string().min(1),
  successCriteria: z.array(z.string().min(1)).min(1),
  expectedOutputKind: SwarmOutputKindSchema.default("research_note"),
  dependsOn: z.array(z.string().min(1)).default([]),
  inputArtifacts: z.array(z.string()).default([]),
  requiresWorktree: z.boolean().default(false),
  timeoutSeconds: z.number().int().positive().default(1200),
  stopCondition: z.string().optional(),
  rationale: z.string().min(1),
});
export type SpawnedAgentSpec = z.infer<typeof SpawnedAgentSpecSchema>;
export type SpawnedAgentSpecInput = z.input<typeof SpawnedAgentSpecSchema>;

export const SwarmPlanSchema = z.object({
  cycle: z.number().int().positive(),
  reasoningSummary: z.string().min(1),
  prosAndCons: ProsAndConsSchema.default({}),
  agents: z.array(SpawnedAgentSpecSchema).min(1),
});
export type SwarmPlan = z.infer<typeof SwarmPlanSchema>;
export type SwarmPlanInput = z.input<typeof SwarmPlanSchema>;

/**
 * Structured payload every dynamically spawned agent must return
 * so upstream outputs can be cleanly injected into downstream agents.
 */
export const SwarmAgentStructuredPayloadSchema = z.object({
  summary: z.string().min(1),
  keyFindings: z.array(z.string()).default([]),
  evidenceStatus: EvidenceStatusSchema.default("hypothesis"),
  artifacts: z.array(z.string()).default([]),
  uncertainties: z.array(z.string()).default([]),
  recommendedNextSteps: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
});
export type SwarmAgentStructuredPayload = z.infer<typeof SwarmAgentStructuredPayloadSchema>;

export const SWARM_AGENT_OUTPUT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "summary",
    "keyFindings",
    "evidenceStatus",
    "artifacts",
    "uncertainties",
    "recommendedNextSteps",
    "confidence",
  ],
  properties: {
    summary: { type: "string" },
    keyFindings: { type: "array", items: { type: "string" } },
    evidenceStatus: {
      type: "string",
      enum: ["verified", "hypothesis", "assumption", "inconclusive"],
    },
    artifacts: { type: "array", items: { type: "string" } },
    uncertainties: { type: "array", items: { type: "string" } },
    recommendedNextSteps: { type: "array", items: { type: "string" } },
    confidence: { type: "number" },
  },
} as const;

export const SwarmAgentResultSchema = z.object({
  agentId: z.string().min(1),
  role: z.string().min(1),
  backend: SwarmBackendSchema,
  status: SwarmAgentStatusSchema,
  summary: z.string(),
  keyFindings: z.array(z.string()).default([]),
  evidenceStatus: EvidenceStatusSchema.default("inconclusive"),
  artifacts: z.array(z.string()).default([]),
  changedFiles: z.array(z.string()).default([]),
  uncertainties: z.array(z.string()).default([]),
  recommendedNextSteps: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).default(0),
  durationMs: z.number().nonnegative().default(0),
  tokensUsed: z.number().int().nonnegative().default(0),
  tokensSaved: z.number().int().nonnegative().default(0),
  upstreamIds: z.array(z.string()).default([]),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  error: z.string().optional(),
});
export type SwarmAgentResult = z.infer<typeof SwarmAgentResultSchema>;

export const SwarmDecisionDraftSchema = z.object({
  reason: z.enum([
    "major_direction_change",
    "ambiguous_objective",
    "missing_resource",
    "recovery_exhausted",
    "methodological_risk",
  ]),
  title: z.string().min(1),
  summary: z.string().min(1),
  options: z.array(z.string().min(1)).min(1),
  recommendation: z.string().optional(),
  impactIfDeferred: z.string().optional(),
});

export const SwarmReflectionSchema = z.object({
  action: z.enum(["spawn_next_cycle", "request_human_decision", "complete", "stop"]),
  summary: z.string().min(1),
  verifiedFindings: z.array(z.string()).default([]),
  openUncertainties: z.array(z.string()).default([]),
  prosAndCons: ProsAndConsSchema.default({}),
  revokeAgentIds: z.array(z.string()).default([]),
  stopReason: z.string().optional(),
  nextFocus: z.string().optional(),
  decisionRequest: SwarmDecisionDraftSchema.optional(),
});
export type SwarmReflection = z.infer<typeof SwarmReflectionSchema>;

export const SwarmCycleRecordSchema = z.object({
  cycle: z.number().int().positive(),
  plan: SwarmPlanSchema,
  agentStatuses: z.record(SwarmAgentStatusSchema),
  agentResults: z.record(SwarmAgentResultSchema),
  reflection: SwarmReflectionSchema.optional(),
  completedAt: z.string().datetime().optional(),
});
export type SwarmCycleRecord = z.infer<typeof SwarmCycleRecordSchema>;

export const SwarmCheckpointSchema = z.object({
  version: z.literal(1),
  runId: z.string().min(1),
  objectiveId: z.string().min(1),
  status: z.enum(["running", "paused_decision", "completed", "stopped"]),
  limits: SwarmLimitsSchema,
  currentCycle: z.number().int().nonnegative(),
  cycles: z.array(SwarmCycleRecordSchema),
  totalTokensUsed: z.number().int().nonnegative(),
  totalTokensSaved: z.number().int().nonnegative(),
  pendingDecisionIds: z.array(z.string()),
  startedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SwarmCheckpoint = z.infer<typeof SwarmCheckpointSchema>;
