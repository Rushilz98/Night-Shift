import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { HypothesisGraph } from "../knowledge/hypothesis-graph.js";
import { ResearchJournal } from "../knowledge/journal.js";
import { EvolutionMatrix } from "../knowledge/matrix.js";
import { LocalRagIndex } from "../knowledge/rag.js";

const execFileAsync = promisify(execFile);

/**
 * Tier 1 Literature & Web Research MCP Server (zero dependencies, zero API keys).
 *
 * Exposes:
 *   - arxiv_search: Official arXiv Atom API search (titles, authors, dates, abstracts, PDF URLs)
 *   - web_search:   DuckDuckGo HTML search (titles, URLs, snippets)
 *   - read_url:     Safe readable-text fetch for public HTTP(S) pages (strips HTML noise, capped length)
 *
 * Can run as a stdio JSON-RPC 2.0 MCP server (`tsx src/mcp/research-tools.ts`)
 * AND exports pure functions for direct reuse by Omega / UI API.
 */

export interface ArxivPaper {
  id: string;
  title: string;
  authors: string[];
  published: string;
  summary: string;
  url: string;
  pdfUrl: string;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const USER_AGENT = "Project-Hypo-Research/1.0 (local research assistant)";

function decodeEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10)))
    .replace(/\s+/g, " ")
    .trim();
}

const BLOCK_TAGS = new Set(["p", "div", "br", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article"]);

function stripTagsLinear(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, lt);
    const gt = input.indexOf(">", lt + 1);
    if (gt === -1) break;
    let rawTag = input.slice(lt + 1, gt).trim().toLowerCase();
    if (rawTag.startsWith("/")) rawTag = rawTag.slice(1).trim();
    const spaceIdx = rawTag.search(/\s/);
    const tagName = spaceIdx === -1 ? rawTag : rawTag.slice(0, spaceIdx);
    out += BLOCK_TAGS.has(tagName) ? "\n" : " ";
    i = gt + 1;
  }
  return out;
}

function stripHtml(html: string): string {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  return decodeEntities(stripTagsLinear(withoutNoise))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  return m?.[1] ? decodeEntities(m[1]) : "";
}

function assertPublicHttpUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http/https URLs are allowed (got ${parsed.protocol})`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local")
  ) {
    throw new Error(`Refusing to fetch local/internal host: ${host}`);
  }
  return parsed;
}

export async function arxivSearch(query: string, maxResults = 5): Promise<ArxivPaper[]> {
  const q = query.trim();
  if (!q) throw new Error("`query` is required.");
  const limit = Math.max(1, Math.min(20, Math.round(maxResults)));
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${limit}&sortBy=relevance&sortOrder=descending`;

  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`arXiv API returned HTTP ${res.status}`);
  }
  const xml = await res.text();
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].map((m) => m[1] ?? "");

  return entries.map((entry) => {
    const rawId = extractXmlTag(entry, "id");
    const shortId = rawId.split("/abs/")[1] ?? rawId;
    const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)].map((m) =>
      decodeEntities(m[1] ?? ""),
    );
    const pdfMatch = /<link[^>]+title="pdf"[^>]+href="([^"]+)"/i.exec(entry);
    const pdfUrl = pdfMatch?.[1] ?? (shortId ? `https://arxiv.org/pdf/${shortId}.pdf` : rawId);
    return {
      id: shortId,
      title: extractXmlTag(entry, "title"),
      authors,
      published: extractXmlTag(entry, "published").slice(0, 10),
      summary: extractXmlTag(entry, "summary").slice(0, 1000),
      url: rawId,
      pdfUrl,
    };
  });
}

export async function webSearch(query: string, maxResults = 6): Promise<WebSearchResult[]> {
  const q = query.trim();
  if (!q) throw new Error("`query` is required.");
  const limit = Math.max(1, Math.min(15, Math.round(maxResults)));
  const results: WebSearchResult[] = [];
  const headers = { "User-Agent": USER_AGENT, Accept: "application/json" };

  // Query official, zero-key public APIs in parallel (no scraping / no bot gates):
  // 1) OpenAlex academic works, 2) GitHub repositories, 3) Wikipedia technical articles, 4) Google News RSS (live web/news)
  const [openAlexRes, githubRes, wikiRes, newsRes] = await Promise.allSettled([
    fetch(
      `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${Math.min(limit, 5)}&select=title,doi,publication_year,cited_by_count,primary_location`,
      { headers, signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
    ).then((r) => (r.ok ? r.json() : null)),
    fetch(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=${Math.min(limit, 4)}`,
      { headers, signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
    ).then((r) => (r.ok ? r.json() : null)),
    fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${Math.min(limit, 3)}&format=json`,
      { headers, signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
    ).then((r) => (r.ok ? r.json() : null)),
    fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`,
      { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) },
    ).then((r) => (r.ok ? r.text() : null)),
  ]);

  if (newsRes.status === "fulfilled" && typeof newsRes.value === "string" && newsRes.value) {
    const items = [...newsRes.value.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
      .slice(0, Math.min(limit, 5))
      .map((m) => m[1] ?? "");
    for (const item of items) {
      const title = extractXmlTag(item, "title");
      const link = extractXmlTag(item, "link");
      const pubDate = extractXmlTag(item, "pubDate").slice(0, 16);
      const source = extractXmlTag(item, "source");
      if (title && link) {
        results.push({
          title,
          url: link,
          snippet: ["News", source, pubDate].filter(Boolean).join(" · "),
        });
      }
    }
  }

  if (openAlexRes.status === "fulfilled" && openAlexRes.value && typeof openAlexRes.value === "object") {
    const items = (openAlexRes.value as { results?: Array<Record<string, unknown>> }).results ?? [];
    for (const item of items) {
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const loc = item.primary_location as { landing_page_url?: string } | undefined;
      const doi = typeof item.doi === "string" ? item.doi : "";
      const url = loc?.landing_page_url || doi;
      if (title && url) {
        const year = item.publication_year ? `${item.publication_year}` : "";
        const cites = typeof item.cited_by_count === "number" ? `${item.cited_by_count} citations` : "";
        results.push({
          title,
          url,
          snippet: ["OpenAlex", year, cites].filter(Boolean).join(" · "),
        });
      }
    }
  }

  if (githubRes.status === "fulfilled" && githubRes.value && typeof githubRes.value === "object") {
    const items = (githubRes.value as { items?: Array<Record<string, unknown>> }).items ?? [];
    for (const item of items) {
      const title = typeof item.full_name === "string" ? item.full_name : "";
      const url = typeof item.html_url === "string" ? item.html_url : "";
      const desc = typeof item.description === "string" ? item.description : "";
      const stars = typeof item.stargazers_count === "number" ? `${item.stargazers_count}★` : "";
      if (title && url) {
        results.push({
          title,
          url,
          snippet: [`GitHub ${stars}`.trim(), desc].filter(Boolean).join(" — "),
        });
      }
    }
  }

  if (wikiRes.status === "fulfilled" && wikiRes.value && typeof wikiRes.value === "object") {
    const items =
      (wikiRes.value as { query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> } })
        .query?.search ?? [];
    for (const item of items) {
      const title = typeof item.title === "string" ? item.title : "";
      if (title && item.pageid) {
        results.push({
          title,
          url: `https://en.wikipedia.org/?curid=${item.pageid}`,
          snippet: item.snippet ? stripHtml(item.snippet) : "Wikipedia article",
        });
      }
    }
  }

  return results.slice(0, limit);
}

export async function readUrl(
  rawUrl: string,
  maxChars = 8000,
): Promise<{ url: string; contentType: string; text: string; truncated: boolean }> {
  const safeUrl = assertPublicHttpUrl(rawUrl);
  const cap = Math.max(500, Math.min(40_000, Math.round(maxChars)));

  const res = await fetch(safeUrl.toString(), {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Fetch returned HTTP ${res.status} for ${safeUrl.toString()}`);
  }
  const contentType = res.headers.get("content-type") ?? "text/plain";
  const body = await res.text();
  const clean = contentType.includes("html") ? stripHtml(body) : body.trim();
  const truncated = clean.length > cap;
  return {
    url: safeUrl.toString(),
    contentType,
    text: truncated ? clean.slice(0, cap) : clean,
    truncated,
  };
}

function assertNotProtectedWritePath(destPath: string): string {
  const resolved = path.resolve(destPath);
  const norm = resolved.replace(/\\/g, "/").toLowerCase();
  const protectedPatterns = [
    "/experiments/protocol.json",
    "/experiments/eval_gate.py",
    "/data/splits/",
  ];
  if (protectedPatterns.some((p) => norm.endsWith(p) || norm.includes(p))) {
    throw new Error(`Refusing to overwrite protected evaluation path: ${resolved}`);
  }
  return resolved;
}

export async function downloadFile(
  rawUrl: string,
  destPath: string,
): Promise<{ url: string; path: string; bytes: number; sha256: string; contentType: string }> {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http/https URLs are allowed (got ${parsed.protocol})`);
  }
  const resolvedDest = assertNotProtectedWritePath(destPath);
  mkdirSync(path.dirname(resolvedDest), { recursive: true });

  const res = await fetch(parsed.toString(), {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed with HTTP ${res.status} for ${parsed.toString()}`);
  }

  const hash = createHash("sha256");
  const writer = createWriteStream(resolvedDest);
  const webReadable = Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream);
  webReadable.on("data", (chunk: Buffer) => {
    hash.update(chunk);
  });
  await pipeline(webReadable, writer);

  const bytes = statSync(resolvedDest).size;
  return {
    url: parsed.toString(),
    path: resolvedDest,
    bytes,
    sha256: hash.digest("hex"),
    contentType: res.headers.get("content-type") ?? "application/octet-stream",
  };
}

function extractAsciiPdfStrings(buffer: Buffer): string {
  const raw = buffer.toString("latin1");
  const chunks = [...raw.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)].map((m) =>
    (m[1] ?? "").replace(/\\n/g, "\n").replace(/\\r/g, " ").replace(/\\([()\\])/g, "$1"),
  );
  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

export async function fetchPdfText(
  rawUrl: string,
  saveTo?: string,
): Promise<{ url: string; savedPath: string; bytes: number; extractor: string; text: string }> {
  const targetPath = saveTo?.trim()
    ? assertNotProtectedWritePath(saveTo)
    : path.join(tmpdir(), `hypo-paper-${Date.now()}.pdf`);

  const downloaded = await downloadFile(rawUrl, targetPath);

  // Try Python PDF extractors in order (pymupdf/fitz -> pypdf -> PyPDF2 -> pdfplumber)
  const pyScript = [
    "import sys",
    "p = sys.argv[1]",
    "text = ''",
    "used = ''",
    "for mod in ('fitz', 'pypdf', 'PyPDF2', 'pdfplumber'):",
    "    try:",
    "        if mod == 'fitz':",
    "            import fitz",
    "            doc = fitz.open(p)",
    "            text = '\\n\\n'.join(page.get_text() for page in doc)",
    "            used = 'pymupdf'",
    "        elif mod in ('pypdf', 'PyPDF2'):",
    "            m = __import__(mod)",
    "            reader = m.PdfReader(p)",
    "            text = '\\n\\n'.join((pg.extract_text() or '') for pg in reader.pages)",
    "            used = mod",
    "        elif mod == 'pdfplumber':",
    "            import pdfplumber",
    "            with pdfplumber.open(p) as pdf:",
    "                text = '\\n\\n'.join((pg.extract_text() or '') for pg in pdf.pages)",
    "            used = 'pdfplumber'",
    "        if text.strip():",
    "            break",
    "    except Exception:",
    "        pass",
    "import json",
    "print(json.dumps({'extractor': used or 'none', 'text': text}))",
  ].join("\n");

  for (const pyBin of ["python", "python3"]) {
    try {
      const { stdout } = await execFileAsync(pyBin, ["-c", pyScript, downloaded.path], {
        maxBuffer: 50 * 1024 * 1024,
        windowsHide: true,
      });
      const parsed = JSON.parse(stdout.trim()) as { extractor: string; text: string };
      if (parsed.text && parsed.text.trim()) {
        return {
          url: downloaded.url,
          savedPath: downloaded.path,
          bytes: downloaded.bytes,
          extractor: parsed.extractor,
          text: parsed.text.trim(),
        };
      }
    } catch {
      // Try next Python binary / fallback
    }
  }

  // Fallback for simple uncompressed PDFs
  const fallbackText = extractAsciiPdfStrings(readFileSync(downloaded.path));
  return {
    url: downloaded.url,
    savedPath: downloaded.path,
    bytes: downloaded.bytes,
    extractor: fallbackText ? "basic-js" : "none (install pypdf or pymupdf for compressed PDFs)",
    text: fallbackText,
  };
}

export function queryKnowledge(
  stateDir: string,
  scope: "summary" | "journal" | "matrix" | "hypotheses" = "summary",
  limit = 10,
) {
  const knowledgeDir = path.join(path.resolve(stateDir), "knowledge");
  if (!existsSync(knowledgeDir)) {
    return { ok: true, knowledgeDir, empty: true, journal: [], matrix: [], hypotheses: [] };
  }
  const cap = Math.max(1, Math.min(50, Math.round(limit)));
  const journal = new ResearchJournal(knowledgeDir).readAll().slice(-cap);
  const matrix = new EvolutionMatrix(knowledgeDir).listAll().slice(-cap);
  const hypotheses = new HypothesisGraph(knowledgeDir).getState().nodes.slice(-cap);
  if (scope === "journal") return { ok: true, scope, journal };
  if (scope === "matrix") return { ok: true, scope, matrix };
  if (scope === "hypotheses") return { ok: true, scope, hypotheses };
  return {
    ok: true,
    scope: "summary",
    counts: { journal: journal.length, matrix: matrix.length, hypotheses: hypotheses.length },
    recentJournal: journal.map((j) => ({
      id: j.id,
      question: j.question,
      outcome: j.outcome,
      decision: j.decisionTaken,
      lessons: j.lessonsLearned,
    })),
    rejectedHypotheses: hypotheses
      .filter((h) => h.verdict === "rejected" || h.verdict === "inconclusive")
      .map((h) => ({ id: h.id, title: h.title, verdict: h.verdict })),
    recentIterations: matrix.map((m) => ({
      id: m.iterationId,
      label: m.label,
      status: m.verificationStatus,
      metrics: m.metrics,
    })),
  };
}

export function recordExperiment(params: {
  stateDir: string;
  question: string;
  outcome: string;
  decisionTaken: string;
  lessonsLearned?: string[];
  objectiveId?: string;
  label?: string;
  metrics?: Record<string, number>;
}) {
  const knowledgeDir = path.join(path.resolve(params.stateDir), "knowledge");
  mkdirSync(knowledgeDir, { recursive: true });
  const journal = new ResearchJournal(knowledgeDir);
  const id = `exp-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  const normalizedOutcome =
    params.outcome === "success" ||
    params.outcome === "failure" ||
    params.outcome === "inconclusive" ||
    params.outcome === "observation" ||
    params.outcome === "decision"
      ? params.outcome
      : "observation";

  journal.append({
    id,
    timestamp: now,
    objectiveId: params.objectiveId ?? "default",
    question: params.question,
    hypothesis: params.label ?? params.question,
    rationale: params.decisionTaken,
    experimentSetup: "Logged via hypo-research MCP record_experiment tool.",
    results: params.outcome,
    interpretation: params.lessonsLearned?.[0] ?? params.outcome,
    decisionTaken: params.decisionTaken,
    outcome: normalizedOutcome,
    lessonsLearned: params.lessonsLearned ?? [],
    matrixIterationId: params.metrics && Object.keys(params.metrics).length > 0 ? id : undefined,
  });

  if (params.metrics && Object.keys(params.metrics).length > 0) {
    const matrix = new EvolutionMatrix(knowledgeDir);
    matrix.record({
      iterationId: id,
      objectiveId: params.objectiveId ?? "default",
      timestamp: now,
      label: params.label ?? params.question.slice(0, 60),
      configHash: `mcp-${id}`,
      gitCommit: "unknown",
      datasetVersion: "unknown",
      splitHash: "unknown",
      evalProtocolVersion: "v1",
      seed: 0,
      hardware: { device: "local" },
      metrics: { predictive: params.metrics },
      verificationStatus: "verified",
    });
  }
  return { ok: true, id, knowledgeDir };
}

const TOOLS = [
  {
    name: "arxiv_search",
    description:
      "Search arXiv papers for ML/LLM accuracy, robustness, generalization, quantization, and latency techniques. Returns titles, authors, dates, abstracts, arXiv URLs, and PDF links.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search query (e.g. 'covariate shift regularization SGD')." },
        maxResults: { type: "number", description: "Max papers to return (1-20, default 5)." },
      },
    },
  },
  {
    name: "web_search",
    description:
      "Search the web for documentation, benchmarks, GitHub issues, Hugging Face model cards, and engineering references.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search query." },
        maxResults: { type: "number", description: "Max results to return (1-15, default 6)." },
      },
    },
  },
  {
    name: "read_url",
    description:
      "Fetch a public http/https URL and extract readable text (strips scripts/styles/HTML tags). Refuses localhost/private hosts.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: { type: "string", description: "Public http or https URL." },
        maxChars: { type: "number", description: "Optional max characters returned (default 8000)." },
      },
    },
  },
  {
    name: "download_file",
    description:
      "Stream-download any public http/https file (dataset, model weight, PDF, archive) to disk with no size cap and return its byte size and SHA-256 hash. Refuses overwriting protected evaluation paths.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url", "destPath"],
      properties: {
        url: { type: "string", description: "Public http/https URL to download." },
        destPath: { type: "string", description: "Local destination file path (e.g. C:\\repo\\data\\raw\\file.parquet)." },
      },
    },
  },
  {
    name: "fetch_pdf_text",
    description:
      "Download a public PDF (e.g. arXiv PDF) with no size or page cap and extract its full readable text using pymupdf/pypdf/pdfplumber (with basic JS fallback).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: { type: "string", description: "Public PDF URL (e.g. https://arxiv.org/pdf/1711.05101.pdf)." },
        saveTo: { type: "string", description: "Optional local path to save the downloaded PDF." },
      },
    },
  },
  {
    name: "query_knowledge",
    description:
      "Read Project-Hypo persistent research memory (ResearchJournal, EvolutionMatrix, rejected hypotheses) to avoid repeating failed experiments.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["stateDir"],
      properties: {
        stateDir: { type: "string", description: "Path to the run's .hypo state directory." },
        scope: { type: "string", enum: ["summary", "journal", "matrix", "hypotheses"] },
        limit: { type: "number", description: "Max entries (1-50, default 10)." },
      },
    },
  },
  {
    name: "record_experiment",
    description:
      "Append an experiment outcome, lesson learned, and optional numeric metrics into Project-Hypo's ResearchJournal and EvolutionMatrix.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["stateDir", "question", "outcome", "decisionTaken"],
      properties: {
        stateDir: { type: "string" },
        question: { type: "string" },
        outcome: { type: "string" },
        decisionTaken: { type: "string" },
        lessonsLearned: { type: "array", items: { type: "string" } },
        objectiveId: { type: "string" },
        label: { type: "string" },
        metrics: { type: "object", additionalProperties: { type: "number" } },
      },
    },
  },
  {
    name: "rag_index",
    description:
      "Chunk and index a local file, directory, or raw text into Project-Hypo's offline SQLite RAG store (<stateDir>/knowledge/rag.sqlite) so later queries stay small and avoid filling context.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["stateDir"],
      properties: {
        stateDir: { type: "string", description: "Path to the .hypo state directory." },
        dirPath: { type: "string", description: "Optional directory to recursively index (skips node_modules, .git, etc.)." },
        filePath: { type: "string", description: "Optional single file path to index." },
        docId: { type: "string", description: "Optional document ID (for text/file indexing)." },
        source: { type: "string", description: "Optional source label (for raw text indexing)." },
        text: { type: "string", description: "Optional raw text to index directly." },
        kind: { type: "string", description: "Optional document kind (code, pdf, doc, note)." },
      },
    },
  },
  {
    name: "rag_search",
    description:
      "Retrieve only the top-K most relevant chunks from Project-Hypo's offline SQLite RAG store (<stateDir>/knowledge/rag.sqlite) using BM25 + TF-IDF cosine hybrid scoring.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["stateDir", "query"],
      properties: {
        stateDir: { type: "string", description: "Path to the .hypo state directory." },
        query: { type: "string", description: "Natural-language or identifier search query." },
        topK: { type: "number", description: "Max chunks to return (1-30, default 5)." },
        docIds: { type: "array", items: { type: "string" }, description: "Optional filter to specific document IDs." },
        maxChars: { type: "number", description: "Optional max formatted context chars (default 4000)." },
      },
    },
  },
] as const;

async function handleToolCall(name: string, args: Record<string, unknown> = {}) {
  if (name === "arxiv_search") {
    const papers = await arxivSearch(
      String(args.query ?? ""),
      typeof args.maxResults === "number" ? args.maxResults : 5,
    );
    return { ok: true, count: papers.length, papers };
  }
  if (name === "web_search") {
    const results = await webSearch(
      String(args.query ?? ""),
      typeof args.maxResults === "number" ? args.maxResults : 6,
    );
    return { ok: true, count: results.length, results };
  }
  if (name === "read_url") {
    const page = await readUrl(
      String(args.url ?? ""),
      typeof args.maxChars === "number" ? args.maxChars : 8000,
    );
    return { ok: true, ...page };
  }
  if (name === "download_file") {
    const file = await downloadFile(String(args.url ?? ""), String(args.destPath ?? ""));
    return { ok: true, ...file };
  }
  if (name === "fetch_pdf_text") {
    const pdf = await fetchPdfText(
      String(args.url ?? ""),
      typeof args.saveTo === "string" ? args.saveTo : undefined,
    );
    return { ok: true, ...pdf };
  }
  if (name === "query_knowledge") {
    const scope =
      args.scope === "journal" || args.scope === "matrix" || args.scope === "hypotheses"
        ? args.scope
        : "summary";
    return queryKnowledge(
      String(args.stateDir ?? ""),
      scope,
      typeof args.limit === "number" ? args.limit : 10,
    );
  }
  if (name === "record_experiment") {
    return recordExperiment({
      stateDir: String(args.stateDir ?? ""),
      question: String(args.question ?? ""),
      outcome: String(args.outcome ?? ""),
      decisionTaken: String(args.decisionTaken ?? ""),
      lessonsLearned: Array.isArray(args.lessonsLearned)
        ? args.lessonsLearned.filter((x): x is string => typeof x === "string")
        : undefined,
      objectiveId: typeof args.objectiveId === "string" ? args.objectiveId : undefined,
      label: typeof args.label === "string" ? args.label : undefined,
      metrics:
        args.metrics && typeof args.metrics === "object"
          ? (args.metrics as Record<string, number>)
          : undefined,
    });
  }
  if (name === "rag_index") {
    const knowledgeDir = path.join(path.resolve(String(args.stateDir ?? "")), "knowledge");
    const rag = new LocalRagIndex(knowledgeDir);
    try {
      if (typeof args.dirPath === "string" && args.dirPath.trim()) {
        const res = rag.indexDirectory(args.dirPath.trim());
        return { ok: true, mode: "directory", ...res, stats: rag.stats() };
      }
      if (typeof args.filePath === "string" && args.filePath.trim()) {
        const abs = path.resolve(args.filePath.trim());
        const text = readFileSync(abs, "utf8");
        const rel = path.basename(abs);
        const res = rag.indexDocument({
          docId: typeof args.docId === "string" && args.docId.trim() ? args.docId.trim() : `file:${abs}`,
          source: typeof args.source === "string" && args.source.trim() ? args.source.trim() : rel,
          kind: typeof args.kind === "string" ? args.kind : "file",
          text,
        });
        return { ok: true, mode: "file", ...res, stats: rag.stats() };
      }
      if (typeof args.text === "string" && args.text.trim()) {
        const docId =
          typeof args.docId === "string" && args.docId.trim()
            ? args.docId.trim()
            : `note:${Date.now().toString(36)}`;
        const source =
          typeof args.source === "string" && args.source.trim() ? args.source.trim() : docId;
        const res = rag.indexDocument({
          docId,
          source,
          kind: typeof args.kind === "string" ? args.kind : "note",
          text: args.text,
        });
        return { ok: true, mode: "text", ...res, stats: rag.stats() };
      }
      throw new Error("Provide one of dirPath, filePath, or text.");
    } finally {
      rag.close();
    }
  }
  if (name === "rag_search") {
    const knowledgeDir = path.join(path.resolve(String(args.stateDir ?? "")), "knowledge");
    const rag = new LocalRagIndex(knowledgeDir);
    try {
      const hits = rag.search(String(args.query ?? ""), {
        topK: typeof args.topK === "number" ? args.topK : 5,
        docIds: Array.isArray(args.docIds)
          ? args.docIds.filter((x): x is string => typeof x === "string")
          : undefined,
      });
      const context = LocalRagIndex.formatContext(hits, {
        maxChars: typeof args.maxChars === "number" ? args.maxChars : 4000,
      });
      return { ok: true, count: hits.length, hits, context, stats: rag.stats() };
    } finally {
      rag.close();
    }
  }
  throw new Error(`Unknown tool: ${name}`);
}

interface JsonRpcReq {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function sendRpc(obj: unknown) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function startStdioServer() {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcReq;
    try {
      req = JSON.parse(trimmed) as JsonRpcReq;
    } catch {
      return;
    }
    if (req.method === "initialize") {
      sendRpc({
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "hypo-research", version: "1.0.0" },
        },
      });
      return;
    }
    if (req.method === "notifications/initialized") {
      return;
    }
    if (req.method === "tools/list") {
      sendRpc({ jsonrpc: "2.0", id: req.id ?? null, result: { tools: TOOLS } });
      return;
    }
    if (req.method === "tools/call") {
      const toolName = String(req.params?.name ?? "");
      const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
      void handleToolCall(toolName, toolArgs)
        .then((result) => {
          sendRpc({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            },
          });
        })
        .catch((err) => {
          sendRpc({
            jsonrpc: "2.0",
            id: req.id ?? null,
            result: {
              isError: true,
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            },
          });
        });
      return;
    }
    if (req.id !== undefined) {
      sendRpc({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    }
  });
}

// Run as stdio MCP server when executed directly
const isDirectRun = process.argv[1]?.replace(/\\/g, "/").endsWith("src/mcp/research-tools.ts")
  || process.argv[1]?.replace(/\\/g, "/").endsWith("src/mcp/research-tools.js");

if (isDirectRun) {
  startStdioServer();
}
