import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { JournalEntrySchema, type JournalEntry, type JournalEntryInput } from "../schemas/index.js";

/**
 * Append-only Research Journal backed by `journal.jsonl` and rendered to `journal.md`.
 * Preserves successful, unsuccessful, and inconclusive attempts for traceability.
 */
export class ResearchJournal {
  private readonly jsonlPath: string;
  private readonly markdownPath: string;

  constructor(baseDir: string) {
    this.jsonlPath = join(baseDir, "journal.jsonl");
    this.markdownPath = join(baseDir, "journal.md");
    this.ensureDir(this.jsonlPath);
  }

  private ensureDir(filePath: string): void {
    const dir = dirname(filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  /**
   * Validates and appends a new entry to `journal.jsonl`, then refreshes `journal.md`.
   */
  append(input: JournalEntryInput): JournalEntry {
    const entry = JournalEntrySchema.parse(input);
    const existing = this.readAll();
    if (existing.some((item) => item.id === entry.id)) {
      throw new Error(`Journal entry id already exists: ${entry.id}`);
    }
    appendFileSync(this.jsonlPath, `${JSON.stringify(entry)}\n`, "utf8");
    this.renderMarkdown([...existing, entry]);
    return entry;
  }

  /**
   * Loads all persisted journal entries in chronological append order.
   */
  readAll(): JournalEntry[] {
    if (!existsSync(this.jsonlPath)) {
      return [];
    }
    const raw = readFileSync(this.jsonlPath, "utf8");
    const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return lines.map((line) => JournalEntrySchema.parse(JSON.parse(line)));
  }

  getById(id: string): JournalEntry | undefined {
    return this.readAll().find((entry) => entry.id === id);
  }

  listByOutcome(outcome: JournalEntry["outcome"]): JournalEntry[] {
    return this.readAll().filter((entry) => entry.outcome === outcome);
  }

  listRelated(entryId: string): JournalEntry[] {
    const entries = this.readAll();
    const target = entries.find((e) => e.id === entryId);
    if (!target) {
      return [];
    }
    const linkedIds = new Set(target.relatedEntryIds);
    return entries.filter(
      (entry) =>
        entry.id !== entryId &&
        (linkedIds.has(entry.id) || entry.relatedEntryIds.includes(entryId)),
    );
  }

  getPaths(): { jsonlPath: string; markdownPath: string } {
    return { jsonlPath: this.jsonlPath, markdownPath: this.markdownPath };
  }

  private renderMarkdown(entries: JournalEntry[]): void {
    const header = [
      "# Research Journal",
      "",
      `Total entries: **${entries.length}**`,
      "",
      "> Auto-generated from `journal.jsonl`. Preserves successful, failed, and inconclusive runs.",
      "",
    ];

    const sections = entries.map((entry) => {
      const lines = [
        `## [${entry.id}] ${entry.question}`,
        `- **Timestamp:** ${entry.timestamp}`,
        `- **Objective:** \`${entry.objectiveId}\``,
        `- **Outcome:** \`${entry.outcome}\` | **Evidence:** \`${entry.evidenceStatus}\``,
        entry.matrixIterationId ? `- **Matrix Iteration:** \`${entry.matrixIterationId}\`` : "",
        `- **Hypothesis:** ${entry.hypothesis}`,
        `- **Rationale:** ${entry.rationale}`,
        `- **Setup:** ${entry.experimentSetup}`,
        `- **Results:** ${entry.results}`,
        `- **Interpretation:** ${entry.interpretation}`,
        `- **Decision:** ${entry.decisionTaken}`,
        entry.nextDirection ? `- **Next Direction:** ${entry.nextDirection}` : "",
      ].filter((line) => line.length > 0);

      if (entry.changes.length > 0) {
        lines.push(`- **Changes:** ${entry.changes.join("; ")}`);
      }
      if (entry.limitations.length > 0) {
        lines.push(`- **Limitations:** ${entry.limitations.join("; ")}`);
      }
      if (entry.lessonsLearned.length > 0) {
        lines.push(`- **Lessons Learned:** ${entry.lessonsLearned.join("; ")}`);
      }
      if (entry.relatedEntryIds.length > 0) {
        lines.push(`- **Related Entries:** ${entry.relatedEntryIds.map((id) => `\`${id}\``).join(", ")}`);
      }
      if (entry.relatedHypothesisIds.length > 0) {
        lines.push(
          `- **Related Hypotheses:** ${entry.relatedHypothesisIds.map((id) => `\`${id}\``).join(", ")}`,
        );
      }

      lines.push("");
      return lines.join("\n");
    });

    writeFileSync(this.markdownPath, `${header.join("\n")}\n${sections.join("\n")}`, "utf8");
  }
}
