import { z } from "zod";

/**
 * Structured output contracts passed to `tirion --output-schema @<file>`
 * and validated on return before Omega consumes them.
 */

export const TirionPatchSummarySchema = z.object({
  status: z.enum(["completed", "partial", "blocked", "failed"]),
  summary: z.string().min(1),
  filesChanged: z.array(z.string()).default([]),
  testsRun: z.array(z.string()).default([]),
  risks: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
});
export type TirionPatchSummary = z.infer<typeof TirionPatchSummarySchema>;

export const TirionDiagnosisSchema = z.object({
  rootCause: z.string().min(1),
  errorCategory: z.enum([
    "syntax_or_type",
    "runtime_bug",
    "oom_or_resource",
    "numerical_instability",
    "generalization_gap",
    "missing_dependency",
    "environment_or_auth",
    "unknown",
  ]),
  proposedFix: z.string().min(1),
  filesToInspect: z.array(z.string()).default([]),
  requiresHumanDecision: z.boolean(),
  confidence: z.number().min(0).max(1),
});
export type TirionDiagnosis = z.infer<typeof TirionDiagnosisSchema>;

export const TirionPlanSchema = z.object({
  steps: z.array(z.string().min(1)).min(1),
  assumptions: z.array(z.string()).default([]),
  estimatedRisk: z.enum(["low", "medium", "high"]),
  successCriteria: z.array(z.string().min(1)).min(1),
});
export type TirionPlan = z.infer<typeof TirionPlanSchema>;

export const TirionReviewSchema = z.object({
  verdict: z.enum(["approve", "request_changes", "block"]),
  findings: z.array(z.string()).default([]),
  protectedPathConcern: z.boolean(),
  summary: z.string().min(1),
});
export type TirionReview = z.infer<typeof TirionReviewSchema>;

export const TIRION_JSON_SCHEMAS = {
  patchSummary: {
    type: "object",
    additionalProperties: false,
    required: ["status", "summary", "filesChanged", "testsRun", "risks", "confidence"],
    properties: {
      status: { type: "string", enum: ["completed", "partial", "blocked", "failed"] },
      summary: { type: "string" },
      filesChanged: { type: "array", items: { type: "string" } },
      testsRun: { type: "array", items: { type: "string" } },
      risks: { type: "array", items: { type: "string" } },
      confidence: { type: "number", minimum: 0, maximum: 1 },
    },
  },
  diagnosis: {
    type: "object",
    additionalProperties: false,
    required: [
      "rootCause",
      "errorCategory",
      "proposedFix",
      "filesToInspect",
      "requiresHumanDecision",
      "confidence",
    ],
    properties: {
      rootCause: { type: "string" },
      errorCategory: {
        type: "string",
        enum: [
          "syntax_or_type",
          "runtime_bug",
          "oom_or_resource",
          "numerical_instability",
          "generalization_gap",
          "missing_dependency",
          "environment_or_auth",
          "unknown",
        ],
      },
      proposedFix: { type: "string" },
      filesToInspect: { type: "array", items: { type: "string" } },
      requiresHumanDecision: { type: "boolean" },
      confidence: { type: "number", minimum: 0, maximum: 1 },
    },
  },
  plan: {
    type: "object",
    additionalProperties: false,
    required: ["steps", "assumptions", "estimatedRisk", "successCriteria"],
    properties: {
      steps: { type: "array", items: { type: "string" }, minItems: 1 },
      assumptions: { type: "array", items: { type: "string" } },
      estimatedRisk: { type: "string", enum: ["low", "medium", "high"] },
      successCriteria: { type: "array", items: { type: "string" }, minItems: 1 },
    },
  },
  review: {
    type: "object",
    additionalProperties: false,
    required: ["verdict", "findings", "protectedPathConcern", "summary"],
    properties: {
      verdict: { type: "string", enum: ["approve", "request_changes", "block"] },
      findings: { type: "array", items: { type: "string" } },
      protectedPathConcern: { type: "boolean" },
      summary: { type: "string" },
    },
  },
} as const;
