export { ResearchJournal } from "./journal.js";
export {
  EvolutionMatrix,
  computeConfigHash,
  compareReproducibilityContext,
  type ReproducibilityMismatch,
} from "./matrix.js";
export {
  HypothesisGraph,
  normalizeSignature,
  type HypothesisGraphState,
} from "./hypothesis-graph.js";
export {
  LocalRagIndex,
  chunkText,
  tokenize,
  type RagChunkHit,
  type RagDocumentSummary,
  type RagStats,
} from "./rag.js";
