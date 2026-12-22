import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LocalRagIndex, chunkText } from "../src/knowledge/rag.js";

describe("LocalRagIndex", () => {
  it("chunks long text with overlap and preserves full coverage", () => {
    const para = "Feature standardization prevents large-scale features from dominating SGD gradients. ";
    const doc = Array.from({ length: 40 }, () => para).join("\n\n");
    const chunks = chunkText(doc, { chunkSize: 500, overlap: 100 });
    assert.ok(chunks.length > 3, "expected multiple overlapping chunks");
    assert.ok(chunks[0].includes("Feature standardization"));
    assert.ok(chunks.every((c) => c.length <= 560));
  });

  it("retrieves the most relevant document chunk and respects idempotency", () => {
    const dir = mkdtempSync(join(tmpdir(), "hypo-rag-test-"));
    try {
      const rag = new LocalRagIndex(dir);
      const first = rag.indexDocument({
        docId: "pdf:adamw",
        source: "adamw.pdf",
        kind: "pdf",
        text: "Decoupled weight decay regularization improves generalization in AdamW by separating L2 penalty from adaptive gradient scaling.",
      });
      assert.equal(first.skipped, false);
      assert.equal(first.chunks, 1);

      const dup = rag.indexDocument({
        docId: "pdf:adamw",
        source: "adamw.pdf",
        kind: "pdf",
        text: "Decoupled weight decay regularization improves generalization in AdamW by separating L2 penalty from adaptive gradient scaling.",
      });
      assert.equal(dup.skipped, true);

      rag.indexDocument({
        docId: "doc:cooking",
        source: "pasta.md",
        kind: "doc",
        text: "Boil salted water for ten minutes and toss spaghetti with olive oil, garlic, and basil.",
      });

      const hits = rag.search("weight decay AdamW generalization", { topK: 2 });
      assert.ok(hits.length >= 1);
      assert.equal(hits[0].source, "adamw.pdf");

      const ctx = LocalRagIndex.formatContext(hits, { maxChars: 160 });
      assert.ok(ctx.length <= 160);
      assert.ok(ctx.includes("adamw.pdf"));

      assert.equal(rag.stats().documentCount, 2);
      assert.equal(rag.removeDocument("doc:cooking"), true);
      assert.equal(rag.stats().documentCount, 1);
      rag.close();
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Ignore transient Windows SQLite temp-dir lock
      }
    }
  });

  it("indexes a codebase directory while skipping node_modules and .git", () => {
    const root = mkdtempSync(join(tmpdir(), "hypo-rag-dir-"));
    const state = mkdtempSync(join(tmpdir(), "hypo-rag-state-"));
    try {
      mkdirSync(join(root, "src"), { recursive: true });
      mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
      mkdirSync(join(root, ".git"), { recursive: true });

      writeFileSync(
        join(root, "src", "model.py"),
        "def predict_proba(self, x):\n    return sigmoid(dot(self.weights, x) + self.bias)\n",
        "utf8",
      );
      writeFileSync(join(root, "node_modules", "pkg", "index.js"), "predict_proba junk", "utf8");
      writeFileSync(join(root, ".git", "config"), "[core]\n", "utf8");

      const rag = new LocalRagIndex(state);
      const result = rag.indexDirectory(root);
      assert.equal(result.filesIndexed, 1);
      const hits = rag.search("predict_proba sigmoid weights");
      assert.equal(hits.length, 1);
      assert.equal(hits[0].source, "src/model.py");
      rag.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(state, { recursive: true, force: true });
    }
  });
});
