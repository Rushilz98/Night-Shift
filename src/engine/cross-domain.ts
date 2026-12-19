import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { HypothesisGraph } from "../knowledge/hypothesis-graph.js";

/**
 * Reusable Technique Knowledge Base + Cross-Domain Synthesis validator.
 * Aligned with autonomous_ai_research_engineer.md Section 5.
 */

export const TechniqueEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceDomain: z.string().min(1),
  abstractProblem: z.string().min(1),
  purpose: z.string().min(1),
  assumptions: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  dependencies: z.array(z.string()).default([]),
  references: z.array(z.string()).default([]),
  empiricalNotes: z.array(z.string()).default([]),
  updatedAt: z.string().datetime(),
});
export type TechniqueEntry = z.infer<typeof TechniqueEntrySchema>;

export const CrossDomainProposalSchema = z.object({
  problemAbstraction: z.string().min(1),
  sourceDomain: z.string().min(1),
  techniqueIds: z.array(z.string().min(1)).min(1),
  scientificRationale: z.string().min(1),
  compatibilityAssessment: z.string().min(1),
  expectedTradeoffs: z.string().min(1),
  falsifiableHypothesis: z.string().min(1),
  validationPlan: z.string().min(1),
  priorWorkCheck: z.string().min(1),
});
export type CrossDomainProposal = z.infer<typeof CrossDomainProposalSchema>;

const TechniqueKbFileSchema = z.object({
  version: z.literal(1),
  techniques: z.array(TechniqueEntrySchema),
});

export class TechniqueKnowledgeBase {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  private load(): TechniqueEntry[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    const parsed = TechniqueKbFileSchema.parse(JSON.parse(readFileSync(this.filePath, "utf8")));
    return parsed.techniques;
  }

  private save(techniques: TechniqueEntry[]): void {
    const validated = TechniqueKbFileSchema.parse({ version: 1, techniques });
    writeFileSync(this.filePath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  }

  upsert(input: z.input<typeof TechniqueEntrySchema>): TechniqueEntry {
    const techniques = this.load();
    const entry = TechniqueEntrySchema.parse(input);
    const idx = techniques.findIndex((item) => item.id === entry.id);
    if (idx === -1) {
      techniques.push(entry);
    } else {
      techniques[idx] = entry;
    }
    this.save(techniques);
    return entry;
  }

  listAll(): TechniqueEntry[] {
    return this.load();
  }

  findByAbstractProblem(query: string): TechniqueEntry[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2);
    if (terms.length === 0) {
      return [];
    }
    return this.load()
      .map((entry) => {
        const haystack = `${entry.name} ${entry.sourceDomain} ${entry.abstractProblem} ${entry.purpose}`.toLowerCase();
        const hits = terms.filter((term) => haystack.includes(term)).length;
        return { entry, hits };
      })
      .filter((item) => item.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .map((item) => item.entry);
  }
}

/**
 * Guards cross-domain proposals against repeating previously rejected hypotheses.
 */
export function evaluateCrossDomainProposal(
  proposal: CrossDomainProposal,
  graph: HypothesisGraph,
  similarityThreshold = 0.55,
): {
  accepted: boolean;
  proposal: CrossDomainProposal;
  rejectedConflicts: Array<{ id: string; title: string; similarity: number }>;
} {
  const validated = CrossDomainProposalSchema.parse(proposal);
  const candidateText = `${validated.problemAbstraction} ${validated.falsifiableHypothesis}`;
  const matches = graph.findSimilarRejected(candidateText, similarityThreshold);

  return {
    accepted: matches.length === 0,
    proposal: validated,
    rejectedConflicts: matches.map((m) => ({
      id: m.node.id,
      title: m.node.title,
      similarity: m.similarity,
    })),
  };
}
