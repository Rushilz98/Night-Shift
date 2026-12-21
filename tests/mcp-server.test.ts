import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { DecisionStore } from "../src/engine/decision-store.js";
import { processJsonRpcMessage } from "../src/mcp/server.js";

describe("Project-Hypo MCP server for Tirion", () => {
  let baseDir: string;
  let stateDir: string;

  beforeEach(() => {
    baseDir = mkdtempSync(join(tmpdir(), "hypo-mcp-test-"));
    stateDir = join(baseDir, ".hypo");
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it("handles initialize, ping, and tools/list JSON-RPC handshake", async () => {
    const init = await processJsonRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize" });
    assert.equal(init?.id, 1);
    assert.equal((init?.result as { serverInfo: { name: string } }).serverInfo.name, "project-hypo-omega");

    const ping = await processJsonRpcMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
    assert.deepEqual(ping?.result, {});

    const list = await processJsonRpcMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      [
        "hypo_decisions",
        "hypo_query_knowledge",
        "hypo_report",
        "hypo_resolve_decision",
        "hypo_start_or_resume",
        "hypo_status",
      ],
    );
  });

  it("returns idle status, resolves decisions, queries knowledge, and generates report", async () => {
    const opts = { rootDir: baseDir, targetDir: baseDir, stateDir };

    const statusRes = await processJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "hypo_status", arguments: {} },
      },
      opts,
    );
    const statusPayload = JSON.parse(
      (statusRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(statusPayload.ok, true);
    assert.equal(statusPayload.status, "idle");

    const decisionsStore = new DecisionStore(join(stateDir, "state", "decisions.json"));
    decisionsStore.add({
      id: "dec-mcp-1",
      createdAt: new Date().toISOString(),
      reason: "major_direction_change",
      title: "Enable feature scaling",
      summary: "Standardize inputs before SGD.",
      options: ["approve", "reject"],
      status: "pending",
    });

    const listRes = await processJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "hypo_decisions", arguments: { status: "pending" } },
      },
      opts,
    );
    const listPayload = JSON.parse(
      (listRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(listPayload.count, 1);

    const resolveRes = await processJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "hypo_resolve_decision",
          arguments: { id: "dec-mcp-1", status: "approved", note: "Approved in Tirion chat" },
        },
      },
      opts,
    );
    const resolvePayload = JSON.parse(
      (resolveRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(resolvePayload.ok, true);
    assert.equal(resolvePayload.decision.status, "approved");

    const knowledgeRes = await processJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "hypo_query_knowledge", arguments: { scope: "summary" } },
      },
      opts,
    );
    const knowledgePayload = JSON.parse(
      (knowledgeRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(knowledgePayload.ok, true);
    assert.equal(knowledgePayload.journalCount, 0);

    const reportRes = await processJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: { name: "hypo_report", arguments: { title: "MCP Test Report" } },
      },
      opts,
    );
    const reportPayload = JSON.parse(
      (reportRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(reportPayload.ok, true);
    assert.ok(existsSync(reportPayload.markdownPath));
    assert.ok(existsSync(reportPayload.htmlPath));
    assert.ok(reportPayload.markdown.includes("MCP Test Report"));
  });

  it("returns -32601 for unknown methods", async () => {
    const res = await processJsonRpcMessage({ jsonrpc: "2.0", id: 99, method: "nope/unknown" });
    assert.equal((res?.error as { code: number }).code, -32601);
  });
});
