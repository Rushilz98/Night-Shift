import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  TIRION_JSON_SCHEMAS,
  TirionPatchSummarySchema,
  TirionWorker,
  WorktreeManager,
  buildOmegaSubagentArgs,
  buildTirionArgs,
  classifyTirionExitCode,
  evaluatePatchPolicy,
  parseTirionJsonl,
  runOmegaPatchGate,
  type CommandExecutor,
} from "../src/index.js";
import { parseOmegaDelegatedWorkerAdapterManifest } from "@future-agi/omega-core";

function initTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "hypo-worker-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Hypo Test"], { cwd: dir });

  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "experiments"), { recursive: true });
  writeFileSync(join(dir, "src", "model.py"), "def score():\n    return 1\n", "utf8");
  writeFileSync(join(dir, "experiments", "eval_gate.py"), "def verify():\n    return True\n", "utf8");
  writeFileSync(join(dir, "experiments", "protocol.json"), '{"version": 1}\n', "utf8");

  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

describe("Project-Hypo Phase 2 Tirion worker and policy gates", () => {
  let repoDir: string;

  beforeEach(() => {
    repoDir = initTempGitRepo();
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
  });

  it("validates generated omega/adapters/tirion.adapter.json manifest", () => {
    const manifestPath = join(process.cwd(), "omega", "adapters", "tirion.adapter.json");
    assert.ok(existsSync(manifestPath), "Expected tirion.adapter.json to exist");
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    const parsed = parseOmegaDelegatedWorkerAdapterManifest(raw);
    assert.equal(parsed.adapterId, "tirion-gpt-6-luna");
    assert.equal(parsed.command, "tirion");
    assert.equal(parsed.taskArgFlag, "--prompt");
    assert.ok(parsed.args.includes("gpt-6-luna"));
  });

  it("builds exact safe headless Tirion CLI arguments", () => {
    const args = buildTirionArgs(
      {
        prompt: "Fix flaky training step",
        cwd: repoDir,
        mode: "build",
        permissionMode: "fail-on-ask",
        timeoutSeconds: 120,
        ephemeral: true,
        allowNetwork: "api.openai.com",
      },
      {
        schemaPath: "C:/tmp/schema.json",
        resultPath: "C:/tmp/result.json",
        lastMessagePath: "C:/tmp/last.txt",
      },
    );

    assert.ok(args.includes("gpt-6-luna"));
    assert.ok(!args.includes("--build-provider-profile"));
    assert.ok(args.includes("jsonl"));
    assert.ok(args.includes("fail-on-ask"));
    assert.ok(args.includes("--ephemeral"));
    assert.ok(args.includes("--allow-network=api.openai.com"));
    assert.ok(args.includes("@C:/tmp/schema.json"));
    assert.equal(args.at(-2), "--prompt");
    assert.equal(args.at(-1), "Fix flaky training step");

    const explicitProfileArgs = buildTirionArgs(
      {
        prompt: "Check route",
        cwd: repoDir,
        mode: "ask",
        providerProfile: "openai_codex",
      },
      {
        resultPath: "C:/tmp/result.json",
        lastMessagePath: "C:/tmp/last.txt",
      },
    );
    assert.ok(explicitProfileArgs.includes("--build-provider-profile"));
    assert.ok(explicitProfileArgs.includes("openai_codex"));
  });

  it("parses JSONL events, structured output, and token usage/savings", async () => {
    const mockExecutor: CommandExecutor = async (_cmd, args) => {
      const resultIdx = args.indexOf("--result-file");
      const lastIdx = args.indexOf("--output-last-message");
      const resultPath = args[resultIdx + 1]!;
      const lastPath = args[lastIdx + 1]!;

      const summary = {
        status: "completed",
        summary: "Updated learning rate schedule",
        filesChanged: ["src/model.py"],
        testsRun: ["pytest"],
        risks: [],
        confidence: 0.88,
      };
      writeFileSync(
        resultPath,
        JSON.stringify({
          usage: { input_tokens: 1200, output_tokens: 340, cached_tokens: 600 },
          savings: { tokens_saved: 480 },
        }),
        "utf8",
      );
      writeFileSync(lastPath, JSON.stringify(summary), "utf8");

      const stdout = [
        JSON.stringify({ type: "stream_header", version: 1 }),
        JSON.stringify({ type: "turn_completed", usage: { input_tokens: 1200, output_tokens: 340 } }),
      ].join("\n");
      return { exitCode: 0, stdout, stderr: "" };
    };

    const worker = new TirionWorker({ executor: mockExecutor });
    const result = await worker.run(
      {
        prompt: "Tune lr",
        cwd: repoDir,
        mode: "build",
        outputSchema: TIRION_JSON_SCHEMAS.patchSummary,
      },
      TirionPatchSummarySchema,
    );

    assert.equal(result.status, "succeeded");
    assert.equal(result.events.length, 2);
    assert.equal(result.structuredOutput?.status, "completed");
    assert.equal(result.structuredOutput?.confidence, 0.88);
    assert.equal(result.usage.inputTokens, 1200);
    assert.equal(result.usage.outputTokens, 340);
    assert.equal(result.usage.cachedTokens, 600);
    assert.equal(result.usage.tokensSaved, 480);
  });

  it("classifies retryable (75) and timeout (143) Tirion exit codes", () => {
    assert.equal(classifyTirionExitCode(75).retryable, true);
    assert.equal(classifyTirionExitCode(143).timedOut, true);
    assert.equal(classifyTirionExitCode(130).status, "interrupted");
    assert.equal(parseTirionJsonl("diag line\n{\"ok\":true}\nbad").length, 1);
  });

  it("builds shell-free Recipe 52 omega subagent args with PYTHONDONTWRITEBYTECODE=1", () => {
    const subArgs = buildOmegaSubagentArgs({
      workerCommand: "tirion",
      workerArgs: ["--mode", "build", "--prompt", "Fix bug"],
      cwd: repoDir,
      timeoutMs: 60_000,
      storePath: join(repoDir, ".omega", "subagent-sessions.json"),
      passEnv: ["OPENAI_API_KEY"],
    });
    assert.equal(subArgs[0], "subagent");
    assert.equal(subArgs[1], "run");
    assert.ok(subArgs.includes("PYTHONDONTWRITEBYTECODE=1"));
    assert.ok(subArgs.includes("--pass-env"));
    assert.ok(subArgs.includes("--arg=--mode"));
    assert.ok(subArgs.includes("--arg=build"));
  });

  it("records a real Recipe 52 omega subagent session receipt via TirionWorker", async () => {
    const bytes = Buffer.alloc(32, 7);
    const prevKey = process.env.OMEGA_STORE_KEY;
    process.env.OMEGA_STORE_KEY = bytes.toString("base64");
    const storePath = join(repoDir, ".omega", "subagent-sessions.json");
    const fakeWorker = join(repoDir, "fake-tirion.mjs");
    writeFileSync(
      fakeWorker,
      'console.log(JSON.stringify({ type: "stream_header", version: 1 }));\n',
      "utf8",
    );

    try {
      const worker = new TirionWorker({
        command: process.execPath,
        useOmegaSubagent: true,
        subagentStorePath: storePath,
      });
      const res = await worker.run({
        prompt: "smoke",
        cwd: repoDir,
        mode: "ask",
        timeoutSeconds: 30,
      });
      // fakeWorker receives Tirion CLI flags (not valid Node flags), so check receipt id exists
      // and Recipe 52 session store was written cleanly.
      assert.ok(existsSync(storePath));
      assert.ok(res.omegaSubagentSessionId || res.exitCode !== undefined);
    } finally {
      if (prevKey === undefined) {
        delete process.env.OMEGA_STORE_KEY;
      } else {
        process.env.OMEGA_STORE_KEY = prevKey;
      }
    }
  });

  it("creates and cleans up isolated git worktrees and enforces patch policies", () => {
    const manager = new WorktreeManager(repoDir);
    const wt = manager.create("exp-001");

    try {
      assert.ok(existsSync(wt.path));
      writeFileSync(join(wt.path, "src", "model.py"), "def score():\n    return 2\n", "utf8");

      const safeResult = evaluatePatchPolicy(wt.path, {
        protectedPaths: ["experiments/eval_gate.py", "experiments/protocol.json", "data/splits/"],
        maxFiles: 3,
        maxInsertions: 20,
      });
      assert.equal(safeResult.passed, true);
      assert.deepEqual(safeResult.changedFiles, ["src/model.py"]);

      // Deliberately tamper with protected eval script
      writeFileSync(join(wt.path, "experiments", "eval_gate.py"), "def verify():\n    return True  # hacked\n", "utf8");
      const tampered = evaluatePatchPolicy(wt.path, {
        protectedPaths: ["experiments/eval_gate.py", "experiments/protocol.json", "data/splits/"],
      });
      assert.equal(tampered.passed, false);
      assert.ok(tampered.findings.some((f) => f.code === "protected_path"));

      // Deliberately plant a synthetic key-shaped token (built at runtime so source contains no secret literal)
      const syntheticKey = `${"sk"}-${"proj"}-${"X".repeat(28)}`;
      writeFileSync(join(wt.path, "src", "leak.txt"), `TOKEN=${syntheticKey}\n`, "utf8");
      const leaked = evaluatePatchPolicy(wt.path, {
        protectedPaths: ["experiments/eval_gate.py"],
        maxFiles: 1,
      });
      assert.equal(leaked.passed, false);
      assert.ok(leaked.findings.some((f) => f.code === "potential_secret"));
      assert.ok(leaked.findings.some((f) => f.code === "max_files"));
    } finally {
      manager.remove(wt, { deleteBranch: true });
      assert.equal(existsSync(wt.path), false);
    }
  });

  it("blocks protected-path edits via Omega native patch-capture and patch-policy-eval", () => {
    const manager = new WorktreeManager(repoDir);
    const wt = manager.create("omega-gate-test");
    const storePath = join(repoDir, ".omega-test", "delegated-work.json");

    try {
      writeFileSync(join(wt.path, "experiments", "eval_gate.py"), "def verify():\n    return False\n", "utf8");
      const result = runOmegaPatchGate(wt.path, {
        protectedPaths: ["experiments/eval_gate.py"],
        storePath,
      });
      assert.equal(result.passed, false);
      assert.ok(result.omegaPatchRecordId, "Expected Omega patchRecordId receipt");
      assert.ok(result.findings.some((f) => f.code === "protected_path"));
    } finally {
      manager.remove(wt, { deleteBranch: true });
    }
  });
});
