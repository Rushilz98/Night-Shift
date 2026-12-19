import { z } from "zod";

/**
 * Shared schemas for Project-Hypo's persistent research knowledge layer.
 * Aligned with autonomous_ai_research_engineer.md Sections 4, 6, 7, 8, and 9.
 */

export const EvidenceStatusSchema = z.enum([
  "verified",
  "hypothesis",
  "assumption",
  "inconclusive",
]);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const VerificationStatusSchema = z.enum([
  "pending",
  "verified",
  "rejected_tamper",
  "failed",
  "inconclusive",
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const ObjectiveDirectionSchema = z.enum(["maximize", "minimize"]);
export type ObjectiveDirection = z.infer<typeof ObjectiveDirectionSchema>;

export const ObjectiveMetricSpecSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  direction: ObjectiveDirectionSchema,
  weight: z.number().positive().default(1),
  unit: z.string().optional(),
});
export type ObjectiveMetricSpec = z.infer<typeof ObjectiveMetricSpecSchema>;

export const ResearchObjectiveSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  primaryMetrics: z.array(ObjectiveMetricSpecSchema).min(1),
  secondaryMetrics: z.array(ObjectiveMetricSpecSchema).default([]),
  constraints: z.array(z.string()).default([]),
  protectedPaths: z.array(z.string()).default([
    "experiments/protocol.json",
    "experiments/eval_gate.py",
    "data/splits/",
  ]),
  budget: z
    .object({
      maxIterations: z.number().int().positive().default(20),
      maxWallClockMinutes: z.number().positive().default(360),
      maxTokensPerRun: z.number().int().positive().optional(),
      maxRetriesPerIssue: z.number().int().nonnegative().default(2),
    })
    .default({}),
  benchmarkRef: z.string().default("stub"),
  createdAt: z.string().datetime(),
});
export type ResearchObjective = z.infer<typeof ResearchObjectiveSchema>;

export const JournalOutcomeSchema = z.enum([
  "success",
  "failure",
  "inconclusive",
  "observation",
  "decision",
]);
export type JournalOutcome = z.infer<typeof JournalOutcomeSchema>;

export const JournalEntrySchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().datetime(),
  objectiveId: z.string().min(1),
  question: z.string().min(1),
  hypothesis: z.string().min(1),
  rationale: z.string().min(1),
  changes: z.array(z.string()).default([]),
  experimentSetup: z.string().min(1),
  results: z.string().min(1),
  interpretation: z.string().min(1),
  limitations: z.array(z.string()).default([]),
  lessonsLearned: z.array(z.string()).default([]),
  outcome: JournalOutcomeSchema,
  evidenceStatus: EvidenceStatusSchema.default("verified"),
  decisionTaken: z.string().min(1),
  nextDirection: z.string().optional(),
  relatedEntryIds: z.array(z.string()).default([]),
  relatedHypothesisIds: z.array(z.string()).default([]),
  matrixIterationId: z.string().optional(),
});
export type JournalEntry = z.infer<typeof JournalEntrySchema>;

export const HardwareContextSchema = z.object({
  device: z.string().min(1),
  vramMb: z.number().nonnegative().optional(),
  ramMb: z.number().nonnegative().optional(),
  cpuCores: z.number().int().positive().optional(),
  precision: z.string().optional(),
});
export type HardwareContext = z.infer<typeof HardwareContextSchema>;

export const CostContextSchema = z.object({
  computeSeconds: z.number().nonnegative().default(0),
  estimatedComputeUsd: z.number().nonnegative().default(0),
  llmInputTokens: z.number().int().nonnegative().default(0),
  llmOutputTokens: z.number().int().nonnegative().default(0),
  llmTokensSaved: z.number().int().nonnegative().default(0),
  estimatedLlmUsd: z.number().nonnegative().default(0),
  modelUsed: z.string().optional(),
});
export type CostContext = z.infer<typeof CostContextSchema>;

/**
 * Eight metric dimensions from autonomous_ai_research_engineer.md Section 4.2.
 * Keys inside each bucket are open so any ML benchmark can record task-specific metrics.
 */
export const MatrixMetricsSchema = z.object({
  predictive: z.record(z.number()).default({}),
  efficiency: z.record(z.number()).default({}),
  complexity: z.record(z.number()).default({}),
  training: z.record(z.number()).default({}),
  resource: z.record(z.number()).default({}),
  robustness: z.record(z.number()).default({}),
  reliability: z.record(z.number()).default({}),
  cost: z.record(z.number()).default({}),
});
export type MatrixMetrics = z.infer<typeof MatrixMetricsSchema>;

export const MatrixRowSchema = z.object({
  iterationId: z.string().min(1),
  objectiveId: z.string().min(1),
  parentIterationId: z.string().nullable().default(null),
  timestamp: z.string().datetime(),
  label: z.string().min(1),
  configHash: z.string().min(1),
  config: z.record(z.unknown()).default({}),
  gitCommit: z.string().min(1),
  datasetVersion: z.string().min(1),
  splitHash: z.string().min(1),
  evalProtocolVersion: z.string().min(1),
  seed: z.number().int(),
  batchSize: z.number().int().positive().optional(),
  hardware: HardwareContextSchema,
  cost: CostContextSchema.default({}),
  metrics: MatrixMetricsSchema.default({}),
  verificationStatus: VerificationStatusSchema.default("pending"),
  notes: z.string().optional(),
});
export type MatrixRow = z.infer<typeof MatrixRowSchema>;
export type MatrixRowInput = z.input<typeof MatrixRowSchema>;
export type JournalEntryInput = z.input<typeof JournalEntrySchema>;
export type HypothesisNodeInput = z.input<typeof HypothesisNodeSchema>;
export type HypothesisEdgeInput = z.input<typeof HypothesisEdgeSchema>;
export type NightShiftEventInput = z.input<typeof NightShiftEventSchema>;

export const HypothesisNodeKindSchema = z.enum([
  "observation",
  "root_cause",
  "evidence",
  "intervention",
  "experiment",
  "result",
  "updated_hypothesis",
  "paper",
  "technique",
  "synthesis",
]);
export type HypothesisNodeKind = z.infer<typeof HypothesisNodeKindSchema>;

export const HypothesisVerdictSchema = z.enum([
  "open",
  "supported",
  "partial",
  "rejected",
  "inconclusive",
]);
export type HypothesisVerdict = z.infer<typeof HypothesisVerdictSchema>;

export const HypothesisNodeSchema = z.object({
  id: z.string().min(1),
  kind: HypothesisNodeKindSchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  domain: z.string().default("general"),
  verdict: HypothesisVerdictSchema.default("open"),
  evidenceStatus: EvidenceStatusSchema.default("hypothesis"),
  tags: z.array(z.string()).default([]),
  signature: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  metadata: z.record(z.unknown()).default({}),
});
export type HypothesisNode = z.infer<typeof HypothesisNodeSchema>;

export const HypothesisEdgeKindSchema = z.enum([
  "explains",
  "supports",
  "rejects",
  "proposes",
  "tests",
  "produces",
  "updates",
  "transfers_from",
  "derived_from",
]);
export type HypothesisEdgeKind = z.infer<typeof HypothesisEdgeKindSchema>;

export const HypothesisEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: HypothesisEdgeKindSchema,
  rationale: z.string().optional(),
  createdAt: z.string().datetime(),
});
export type HypothesisEdge = z.infer<typeof HypothesisEdgeSchema>;

export const DecisionReasonSchema = z.enum([
  "major_direction_change",
  "ambiguous_objective",
  "missing_resource",
  "recovery_exhausted",
  "methodological_risk",
]);
export type DecisionReason = z.infer<typeof DecisionReasonSchema>;

export const DecisionRequestSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  reason: DecisionReasonSchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  options: z.array(z.string()).min(1),
  recommendation: z.string().optional(),
  impactIfDeferred: z.string().optional(),
  status: z.enum(["pending", "approved", "rejected", "steered"]).default("pending"),
  humanResponse: z.string().optional(),
  resolvedAt: z.string().datetime().optional(),
});
export type DecisionRequest = z.infer<typeof DecisionRequestSchema>;

export const NightShiftSeveritySchema = z.enum([
  "info",
  "milestone",
  "warn",
  "error",
  "decision",
]);
export type NightShiftSeverity = z.infer<typeof NightShiftSeveritySchema>;

export const NightShiftEventSchema = z.object({
  timestamp: z.string().datetime(),
  runId: z.string().min(1),
  phase: z.string().min(1),
  agent: z.string().min(1),
  severity: NightShiftSeveritySchema,
  event: z.string().min(1),
  message: z.string().min(1),
  durationMs: z.number().nonnegative().optional(),
  tokensUsed: z.number().int().nonnegative().optional(),
  tokensSaved: z.number().int().nonnegative().optional(),
  refs: z.record(z.string()).default({}),
});
export type NightShiftEvent = z.infer<typeof NightShiftEventSchema>;
