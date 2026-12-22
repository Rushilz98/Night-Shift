import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface RagChunkHit {
  docId: string;
  source: string;
  kind: string;
  chunkIndex: number;
  score: number;
  text: string;
}

export interface RagDocumentSummary {
  docId: string;
  source: string;
  kind: string;
  contentHash: string;
  chunkCount: number;
  charCount: number;
  updatedAt: string;
}

export interface RagStats {
  documentCount: number;
  chunkCount: number;
  totalChars: number;
  dbPath: string;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "when", "at", "by", "for",
  "with", "about", "against", "between", "into", "through", "during", "before", "after",
  "above", "below", "to", "from", "up", "down", "in", "out", "on", "off", "over", "under",
  "is", "am", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do",
  "does", "did", "will", "would", "shall", "should", "can", "could", "may", "might", "must",
  "this", "that", "these", "those", "it", "its", "of", "as", "not", "no", "so", "than",
  "too", "very", "just", "also", "more", "some", "any", "all", "each", "both", "few",
]);

const DEFAULT_SKIP_DIRS = new Set([
  "node_modules", ".git", ".next", "dist", "build", ".worktrees", ".hypo", ".omega",
  "__pycache__", ".venv", "venv", "coverage", "tmp",
]);

const DEFAULT_CODE_EXTENSIONS = new Set([
  ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".txt",
  ".yaml", ".yml", ".toml", ".sql", ".sh", ".ps1", ".go", ".rs", ".java", ".c",
  ".cpp", ".h", ".hpp", ".css", ".html", ".csv",
]);

/**
 * Tokenize text into lowercase alphanumeric terms, splitting camelCase and snake_case
 * so code identifiers (e.g. `predictProba`, `weight_decay`) remain searchable.
 */
export function tokenize(input: string): string[] {
  const expanded = input
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_/\\.:;()[\]{}<>,'"`!?=+*|&^%$#@~-]+/g, " ")
    .toLowerCase();
  const raw = expanded.match(/[a-z0-9]+/g) ?? [];
  const tokens: string[] = [];
  for (const tok of raw) {
    if (tok.length <= 1 && !/\d/.test(tok)) continue;
    if (STOP_WORDS.has(tok)) continue;
    tokens.push(tok);
  }
  return tokens;
}

/**
 * Overlapping boundary-aware chunker that prefers paragraph, newline, or sentence splits
 * so functions and explanations aren't sliced abruptly mid-thought.
 */
export function chunkText(
  input: string,
  options: { chunkSize?: number; overlap?: number } = {},
): string[] {
  const chunkSize = Math.max(200, options.chunkSize ?? 1200);
  const overlap = Math.max(0, Math.min(Math.floor(chunkSize * 0.4), options.overlap ?? 200));
  const text = input.replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  if (text.length <= chunkSize) return [text];

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(text.length, start + chunkSize);
    if (end < text.length) {
      const windowStart = Math.max(start + Math.floor(chunkSize * 0.55), start + 1);
      const slice = text.slice(windowStart, end);
      const breakCandidates = [
        slice.lastIndexOf("\n\n"),
        slice.lastIndexOf("\n"),
        slice.lastIndexOf(". "),
        slice.lastIndexOf(" "),
      ];
      const bestBreak = breakCandidates.find((idx) => idx > 0);
      if (bestBreak !== undefined) {
        end = windowStart + bestBreak + 1;
      }
    }
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }

  return chunks;
}

function buildTermCounts(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return counts;
}

/**
 * Zero-dependency, offline SQLite-backed Local RAG index using BM25 + TF-IDF cosine hybrid scoring.
 * Uses Node's built-in `node:sqlite` (no external API keys, no network calls, no extra npm packages).
 */
export class LocalRagIndex {
  private readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(baseDir: string) {
    this.dbPath = join(resolve(baseDir), "rag.sqlite");
    const dir = dirname(this.dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rag_documents (
        doc_id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        kind TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        chunk_count INTEGER NOT NULL,
        char_count INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rag_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        token_count INTEGER NOT NULL,
        tf_json TEXT NOT NULL,
        FOREIGN KEY (doc_id) REFERENCES rag_documents(doc_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_rag_chunks_doc ON rag_chunks(doc_id);
      PRAGMA foreign_keys = ON;
    `);
  }

  /**
   * Chunk and index a document idempotently. Skips re-indexing when the content SHA-256 matches.
   */
  indexDocument(params: {
    docId: string;
    source: string;
    text: string;
    kind?: string;
    chunkSize?: number;
    overlap?: number;
  }): { docId: string; chunks: number; skipped: boolean } {
    const docId = params.docId.trim();
    if (!docId) throw new Error("docId is required");
    const text = params.text ?? "";
    const contentHash = createHash("sha256").update(text).digest("hex").slice(0, 16);

    const existing = this.db
      .prepare(`SELECT content_hash, chunk_count FROM rag_documents WHERE doc_id = ?`)
      .get(docId) as { content_hash: string; chunk_count: number } | undefined;

    if (existing && existing.content_hash === contentHash) {
      return { docId, chunks: existing.chunk_count, skipped: true };
    }

    const chunks = chunkText(text, {
      chunkSize: params.chunkSize,
      overlap: params.overlap,
    });
    const now = new Date().toISOString();
    const kind = params.kind ?? "document";

    this.db.exec("BEGIN");
    try {
      this.db.prepare(`DELETE FROM rag_chunks WHERE doc_id = ?`).run(docId);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO rag_documents
           (doc_id, source, kind, content_hash, chunk_count, char_count, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(docId, params.source, kind, contentHash, chunks.length, text.length, now);

      const insertChunk = this.db.prepare(
        `INSERT INTO rag_chunks (doc_id, chunk_index, text, token_count, tf_json)
         VALUES (?, ?, ?, ?, ?)`,
      );

      for (let i = 0; i < chunks.length; i += 1) {
        const piece = chunks[i];
        const tokens = tokenize(piece);
        const tf = Object.fromEntries(buildTermCounts(tokens));
        insertChunk.run(docId, i, piece, tokens.length, JSON.stringify(tf));
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { docId, chunks: chunks.length, skipped: false };
  }

  /**
   * Index all matching text/code files under a directory, skipping heavy/generated folders.
   */
  indexDirectory(
    dirPath: string,
    options: { maxFiles?: number; maxFileBytes?: number; extensions?: Set<string> } = {},
  ): { filesIndexed: number; filesSkipped: number; totalChunks: number } {
    const root = resolve(dirPath);
    if (!existsSync(root)) throw new Error(`Directory not found: ${root}`);
    const maxFiles = Math.max(1, options.maxFiles ?? 250);
    const maxFileBytes = Math.max(1024, options.maxFileBytes ?? 512 * 1024);
    const exts = options.extensions ?? DEFAULT_CODE_EXTENSIONS;

    let filesIndexed = 0;
    let filesSkipped = 0;
    let totalChunks = 0;

    const walk = (current: string) => {
      if (filesIndexed + filesSkipped >= maxFiles) return;
      const entries = readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        if (filesIndexed + filesSkipped >= maxFiles) break;
        if (entry.isDirectory()) {
          if (DEFAULT_SKIP_DIRS.has(entry.name)) continue;
          walk(join(current, entry.name));
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = extname(entry.name).toLowerCase();
        if (!exts.has(ext)) continue;
        const abs = join(current, entry.name);
        try {
          const st = statSync(abs);
          if (st.size === 0 || st.size > maxFileBytes) continue;
          const content = readFileSync(abs, "utf8");
          if (content.includes("\u0000")) continue; // skip binary files
          const rel = relative(root, abs).replace(/\\/g, "/");
          const res = this.indexDocument({
            docId: `file:${rel}`,
            source: rel,
            kind: ext === ".md" || ext === ".txt" ? "doc" : "code",
            text: content,
          });
          if (res.skipped) filesSkipped += 1;
          else filesIndexed += 1;
          totalChunks += res.chunks;
        } catch {
          // Skip unreadable files
        }
      }
    };

    walk(root);
    return { filesIndexed, filesSkipped, totalChunks };
  }

  /**
   * Retrieve the top-K most relevant chunks using BM25 + TF-IDF cosine hybrid ranking.
   */
  search(
    query: string,
    options: { topK?: number; docIds?: string[]; minScore?: number } = {},
  ): RagChunkHit[] {
    const queryTokens = tokenize(query);
    if (queryTokens.length === 0) return [];
    const topK = Math.max(1, Math.min(30, options.topK ?? 5));
    const minScore = options.minScore ?? 0.01;

    const queryTf = buildTermCounts(queryTokens);
    const uniqueQueryTerms = Array.from(queryTf.keys());

    let rows: Array<{
      doc_id: string;
      source: string;
      kind: string;
      chunk_index: number;
      text: string;
      token_count: number;
      tf_json: string;
    }>;

    if (options.docIds && options.docIds.length > 0) {
      const placeholders = options.docIds.map(() => "?").join(",");
      rows = this.db
        .prepare(
          `SELECT c.doc_id, d.source, d.kind, c.chunk_index, c.text, c.token_count, c.tf_json
           FROM rag_chunks c
           JOIN rag_documents d ON d.doc_id = c.doc_id
           WHERE c.doc_id IN (${placeholders})`,
        )
        .all(...options.docIds) as typeof rows;
    } else {
      rows = this.db
        .prepare(
          `SELECT c.doc_id, d.source, d.kind, c.chunk_index, c.text, c.token_count, c.tf_json
           FROM rag_chunks c
           JOIN rag_documents d ON d.doc_id = c.doc_id`,
        )
        .all() as typeof rows;
    }

    const totalDocs = rows.length;
    if (totalDocs === 0) return [];

    // Parse term frequencies and compute document frequency (DF) for query terms
    const parsedRows = rows.map((row) => {
      const tf = JSON.parse(row.tf_json) as Record<string, number>;
      return { row, tf };
    });

    const avgDocLen =
      parsedRows.reduce((sum, r) => sum + Math.max(1, r.row.token_count), 0) / totalDocs;

    const df = new Map<string, number>();
    for (const term of uniqueQueryTerms) {
      let count = 0;
      for (const r of parsedRows) {
        if ((r.tf[term] ?? 0) > 0) count += 1;
      }
      df.set(term, count);
    }

    const idf = new Map<string, number>();
    for (const term of uniqueQueryTerms) {
      const termDf = df.get(term) ?? 0;
      // Smooth BM25 IDF (always positive even on tiny 1-2 doc corpora)
      idf.set(term, Math.log(1 + (totalDocs - termDf + 0.5) / (termDf + 0.5)));
    }

    const queryNorm = Math.sqrt(
      uniqueQueryTerms.reduce((sum, term) => {
        const w = (queryTf.get(term) ?? 0) * (idf.get(term) ?? 0);
        return sum + w * w;
      }, 0),
    ) || 1;

    const k1 = 1.5;
    const b = 0.75;
    const scored: RagChunkHit[] = [];

    for (const { row, tf } of parsedRows) {
      const docLen = Math.max(1, row.token_count);
      let bm25 = 0;
      let dot = 0;
      let docSq = 0;

      for (const term of uniqueQueryTerms) {
        const freq = tf[term] ?? 0;
        if (freq <= 0) continue;
        const termIdf = idf.get(term) ?? 0;
        bm25 += termIdf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (docLen / avgDocLen))));
        dot += (queryTf.get(term) ?? 0) * termIdf * (freq * termIdf);
      }

      if (bm25 <= 0) continue;

      for (const [t, f] of Object.entries(tf)) {
        const w = f * (idf.get(t) ?? 0.5);
        docSq += w * w;
      }
      const cosine = dot / (queryNorm * (Math.sqrt(docSq) || 1));
      const hybrid = bm25 * 0.7 + cosine * 3.0;

      if (hybrid >= minScore) {
        scored.push({
          docId: row.doc_id,
          source: row.source,
          kind: row.kind,
          chunkIndex: row.chunk_index,
          score: Number(hybrid.toFixed(4)),
          text: row.text,
        });
      }
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  /**
   * Format retrieved hits into a compact Markdown context block capped to `maxChars`.
   */
  static formatContext(hits: RagChunkHit[], options: { maxChars?: number } = {}): string {
    const maxChars = Math.max(1, options.maxChars ?? 4000);
    if (hits.length === 0) return "";
    const parts: string[] = [];
    let used = 0;
    for (const hit of hits) {
      const header = `### ${hit.source} [chunk ${hit.chunkIndex} · score ${hit.score}]`;
      const block = `${header}\n${hit.text}`;
      if (used > 0 && used + block.length > maxChars) break;
      parts.push(block.slice(0, maxChars - used));
      used += block.length + 2;
      if (used >= maxChars) break;
    }
    return parts.join("\n\n");
  }

  listDocuments(): RagDocumentSummary[] {
    const rows = this.db
      .prepare(
        `SELECT doc_id, source, kind, content_hash, chunk_count, char_count, updated_at
         FROM rag_documents ORDER BY updated_at DESC`,
      )
      .all() as Array<{
      doc_id: string;
      source: string;
      kind: string;
      content_hash: string;
      chunk_count: number;
      char_count: number;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      docId: r.doc_id,
      source: r.source,
      kind: r.kind,
      contentHash: r.content_hash,
      chunkCount: r.chunk_count,
      charCount: r.char_count,
      updatedAt: r.updated_at,
    }));
  }

  removeDocument(docId: string): boolean {
    const res = this.db.prepare(`DELETE FROM rag_documents WHERE doc_id = ?`).run(docId);
    return Number(res.changes ?? 0) > 0;
  }

  stats(): RagStats {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as doc_count, COALESCE(SUM(chunk_count), 0) as chunk_count, COALESCE(SUM(char_count), 0) as char_count
         FROM rag_documents`,
      )
      .get() as { doc_count: number; chunk_count: number; char_count: number };
    return {
      documentCount: Number(row.doc_count ?? 0),
      chunkCount: Number(row.chunk_count ?? 0),
      totalChars: Number(row.char_count ?? 0),
      dbPath: this.dbPath,
    };
  }

  close(): void {
    this.db.close();
  }
}
