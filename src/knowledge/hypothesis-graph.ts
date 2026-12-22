import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  HypothesisEdgeSchema,
  HypothesisNodeSchema,
  type HypothesisEdge,
  type HypothesisEdgeInput,
  type HypothesisNode,
  type HypothesisNodeInput,
  type HypothesisVerdict,
} from "../schemas/index.js";

const GraphFileSchema = z.object({
  version: z.literal(1),
  nodes: z.array(HypothesisNodeSchema),
  edges: z.array(HypothesisEdgeSchema),
});

export type HypothesisGraphState = z.infer<typeof GraphFileSchema>;

/**
 * Normalizes free text into a compact signature for duplicate/rejected-direction checks.
 */
export function normalizeSignature(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2)
    .sort((a, b) => a.localeCompare(b))
    .join(" ");
}

function tokenOverlapScore(sigA: string, sigB: string): number {
  const tokensA = new Set(sigA.split(" ").filter(Boolean));
  const tokensB = new Set(sigB.split(" ").filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      shared += 1;
    }
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return shared / union;
}

/**
 * Persistent Research Hypothesis Graph (`hypotheses.json`).
 * Models: observation -> root_cause -> evidence -> intervention -> experiment -> result -> updated_hypothesis.
 */
export class HypothesisGraph {
  private readonly filePath: string;

  constructor(baseDir: string) {
    this.filePath = join(baseDir, "hypotheses.json");
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  private load(): HypothesisGraphState {
    if (!existsSync(this.filePath)) {
      return { version: 1, nodes: [], edges: [] };
    }
    const raw = readFileSync(this.filePath, "utf8");
    return GraphFileSchema.parse(JSON.parse(raw));
  }

  private save(state: HypothesisGraphState): void {
    const validated = GraphFileSchema.parse(state);
    writeFileSync(this.filePath, JSON.stringify(validated, null, 2), "utf8");
  }

  addNode(input: HypothesisNodeInput): HypothesisNode {
    const state = this.load();
    const node = HypothesisNodeSchema.parse({
      ...input,
      signature: input.signature ?? normalizeSignature(`${input.title} ${input.summary}`),
    });
    if (state.nodes.some((existing) => existing.id === node.id)) {
      throw new Error(`Hypothesis node id already exists: ${node.id}`);
    }
    state.nodes.push(node);
    this.save(state);
    return node;
  }

  updateVerdict(nodeId: string, verdict: HypothesisVerdict, evidenceStatus?: HypothesisNode["evidenceStatus"]): HypothesisNode {
    const state = this.load();
    const target = state.nodes.find((node) => node.id === nodeId);
    if (!target) {
      throw new Error(`Hypothesis node not found: ${nodeId}`);
    }
    target.verdict = verdict;
    if (evidenceStatus) {
      target.evidenceStatus = evidenceStatus;
    }
    target.updatedAt = new Date().toISOString();
    this.save(state);
    return target;
  }

  addEdge(input: HypothesisEdgeInput): HypothesisEdge {
    const state = this.load();
    const edge = HypothesisEdgeSchema.parse(input);
    const hasFrom = state.nodes.some((node) => node.id === edge.from);
    const hasTo = state.nodes.some((node) => node.id === edge.to);
    if (!hasFrom || !hasTo) {
      throw new Error(`Edge references missing node(s): ${edge.from} -> ${edge.to}`);
    }
    const duplicate = state.edges.some(
      (existing) =>
        existing.from === edge.from && existing.to === edge.to && existing.kind === edge.kind,
    );
    if (duplicate) {
      return edge;
    }
    state.edges.push(edge);
    this.save(state);
    return edge;
  }

  getNode(nodeId: string): HypothesisNode | undefined {
    return this.load().nodes.find((node) => node.id === nodeId);
  }

  getState(): HypothesisGraphState {
    return this.load();
  }

  listByVerdict(verdict: HypothesisVerdict): HypothesisNode[] {
    return this.load().nodes.filter((node) => node.verdict === verdict);
  }

  /**
   * Returns previously rejected or inconclusive nodes that closely match a candidate idea.
   */
  findSimilarRejected(
    candidateText: string,
    threshold = 0.55,
  ): Array<{ node: HypothesisNode; similarity: number }> {
    const candidateSig = normalizeSignature(candidateText);
    const state = this.load();
    const matches: Array<{ node: HypothesisNode; similarity: number }> = [];

    for (const node of state.nodes) {
      if (node.verdict !== "rejected" && node.verdict !== "inconclusive") {
        continue;
      }
      const nodeSig = node.signature ?? normalizeSignature(`${node.title} ${node.summary}`);
      const similarity = tokenOverlapScore(candidateSig, nodeSig);
      if (similarity >= threshold) {
        matches.push({ node, similarity });
      }
    }

    return matches.sort((a, b) => b.similarity - a.similarity);
  }

  /**
   * Traces upstream ancestors of a node (for explaining how a conclusion was reached).
   */
  traceUpstream(nodeId: string): HypothesisNode[] {
    const state = this.load();
    const nodeMap = new Map(state.nodes.map((node) => [node.id, node]));
    const visited = new Set<string>([nodeId]);
    const queue = [nodeId];
    const ancestors: HypothesisNode[] = [];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        continue;
      }
      for (const edge of state.edges) {
        if (edge.to === current && !visited.has(edge.from)) {
          visited.add(edge.from);
          const parent = nodeMap.get(edge.from);
          if (parent) {
            ancestors.push(parent);
            queue.push(parent.id);
          }
        }
      }
    }

    return ancestors;
  }

  getFilePath(): string {
    return this.filePath;
  }
}
