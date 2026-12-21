import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { validateAgentWorkflow, type JsonObject, type ToolDefinition } from "@future-agi/omega-core";
import { DecisionStore } from "../src/engine/decision-store.js";
import { createProjectHypoTools } from "../src/studio/tools.js";
import { projectHypoWorkflow } from "../studio.js";
import { TirionWorker, type CommandExecutor } from "../src/workers/tirion-worker.js";
import { evaluatePatchPolicy } from "../src/workers/policy-gate.js";

function initTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "hypo-studio-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Hypo Test"], { cwd: dir });
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "experiments"), { recursive: true });
  writeFileSync(join(dir, "src", "app.py"), "def run():\n    return 1\n", "utf8");
  writeFileSync(join(dir, "experiments", "protocol.json"), '{"v": 1}\n', "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

const dummyContext = {} as Parameters<ToolDefinition["execute"]>[1];

describe("Omega Studio integration tools", () => {
  let repoDir: string;
  let stateDir: string;

  beforeEach(() => {
    repoDir = initTempGitRepo();
    stateDir = join(repoDir, ".hypo");
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
  });

  it("exposes expected tools with explicit approval metadata", () => {
    const tools = createProjectHypoTools({ rootDir: repoDir, targetDir: repoDir, stateDir });
    const byName = new Map(tools.map((t) => [t.name, t]));

    assert.deepEqual(
      [...byName.keys()].sort(),
      [
        "delegate_to_tirion",
        "evaluate_patch_policy",
        "list_decisions",
        "query_knowledge",
        "record_research_entry",
        "resolve_decision",
      ],
    );
    assert.equal(byName.get("delegate_to_tirion")?.annotations?.approval?.mode, "always");
    assert.equal(byName.get("delegate_to_tirion")?.annotations?.risk, "high");
    assert.equal(byName.get("resolve_decision")?.annotations?.approval?.mode, "always");
    assert.equal(byName.get("query_knowledge")?.annotations?.approval?.mode, "never");
    assert.equal(byName.get("evaluate_patch_policy")?.annotations?.approval?.mode, "never");
  });

  it("records and queries ResearchJournal and HypothesisGraph entries", async () => {
    const tools = createProjectHypoTools({ rootDir: repoDir, targetDir: repoDir, stateDir });
    const recordTool = tools.find((t) => t.name === "record_research_entry")!;
    const queryTool = tools.find((t) => t.name === "query_knowledge")!;

    const recorded = (await recordTool.execute(
      {
        question: "Does lr=0.001 stabilize validation loss?",
        results: "Validation loss decreased from 0.9 to 0.45.",
        outcome: "success",
        evidenceStatus: "verified",
        addHypothesisNode: true,
        hypothesisKind: "experiment",
      },
      dummyContext,
    )) as JsonObject;

    assert.equal(recorded.ok, true);
    assert.ok(typeof recorded.entryId === "string");
    assert.ok(typeof recorded.hypothesisNodeId === "string");

    const summary = (await queryTool.execute({ scope: "summary" }, dummyContext)) as JsonObject;
    assert.equal(summary.journalCount, 1);
    assert.equal(summary.hypothesisNodeCount, 1);
  });

  it("lists and resolves HITL DecisionStore entries", async () => {
    const decisionsPath = join(stateDir, "state", "decisions.json");
    const store = new DecisionStore(decisionsPath);
    store.add({
      id: "dec-1",
      createdAt: new Date().toISOString(),
      reason: "major_direction_change",
      title: "Switch optimizer",
      summary: "Consider switching to AdamW.",
      options: ["keep", "switch"],
      status: "pending",
    });

    const tools = createProjectHypoTools({ rootDir: repoDir, targetDir: repoDir, stateDir });
    const listTool = tools.find((t) => t.name === "list_decisions")!;
    const resolveTool = tools.find((t) => t.name === "resolve_decision")!;

    const pending = (await listTool.execute({ status: "pending" }, dummyContext)) as JsonObject;
    assert.equal(pending.count, 1);

    const resolved = (await resolveTool.execute(
      { id: "dec-1", status: "approved", note: "Proceed with AdamW" },
      dummyContext,
    )) as JsonObject;
    assert.equal(resolved.ok, true);

    const after = (await listTool.execute({ status: "pending" }, dummyContext)) as JsonObject;
    assert.equal(after.count, 0);
  });

  it("delegates code edits to Tirion in an isolated worktree and preserves passing branch", async () => {
    const mockExecutor: CommandExecutor = async (_cmd, args, opts) => {
      assert.ok(args.includes("--prompt"));
      writeFileSync(join(opts.cwd, "src", "app.py"), "def run():\n    return 2\n", "utf8");
      return {
        exitCode: 0,
        stdout: '{"type":"done"}\n',
        stderr: "",
      };
    };

    const tools = createProjectHypoTools({
      rootDir: repoDir,
      targetDir: repoDir,
      stateDir,
      worker: new TirionWorker({ executor: mockExecutor, useOmegaSubagent: false }),
      policyRunner: (workspaceDir, protectedPaths) =>
        evaluatePatchPolicy(workspaceDir, { protectedPaths }),
    });
    const delegateTool = tools.find((t) => t.name === "delegate_to_tirion")!;

    const result = (await delegateTool.execute(
      { task: "Update run() to return 2", mode: "build", taskId: "bump-run" },
      dummyContext,
    )) as JsonObject;

    assert.equal(result.ok, true);
    assert.equal(result.policyPassed, true);
    assert.equal(result.sonarGate, "deferred");
    assert.deepEqual(result.changedFiles, ["src/app.py"]);
    assert.ok(typeof result.branch === "string" && (result.branch as string).startsWith("hypo/studio-"));
    assert.ok(typeof result.worktreePath === "string" && existsSync(result.worktreePath as string));
    // Main repo root stays untouched.
    assert.equal(readFileSync(join(repoDir, "src", "app.py"), "utf8"), "def run():\n    return 1\n");
    assert.ok(existsSync(join(stateDir, "runs", "night-shift.log")));
  });

  it("blocks protected-path edits from Tirion and cleans up the offending worktree", async () => {
    const mockExecutor: CommandExecutor = async (_cmd, _args, opts) => {
      writeFileSync(join(opts.cwd, "experiments", "protocol.json"), '{"v": 999}\n', "utf8");
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    const tools = createProjectHypoTools({
      rootDir: repoDir,
      targetDir: repoDir,
      stateDir,
      worker: new TirionWorker({ executor: mockExecutor, useOmegaSubagent: false }),
      policyRunner: (workspaceDir, protectedPaths) =>
        evaluatePatchPolicy(workspaceDir, { protectedPaths }),
    });
    const delegateTool = tools.find((t) => t.name === "delegate_to_tirion")!;

    const result = (await delegateTool.execute(
      { task: "Modify protocol", mode: "build", taskId: "bad-edit" },
      dummyContext,
    )) as JsonObject;

    assert.equal(result.ok, false);
    assert.equal(result.policyPassed, false);
    assert.equal(result.branch, null);
    assert.equal(result.worktreePath, null);
    assert.equal(result.sonarGate, "deferred");
    assert.equal(readFileSync(join(repoDir, "experiments", "protocol.json"), "utf8"), '{"v": 1}\n');
  });

  it("validates projectHypoWorkflow graph structure", () => {
    const issues = validateAgentWorkflow(projectHypoWorkflow.workflow);
    assert.deepEqual(issues, []);
    const nodeIds = projectHypoWorkflow.workflow.nodes.map((node) => node.id);
    assert.deepEqual(nodeIds, [
      "input",
      "plan_research",
      "approve_edit",
      "tirion_worker",
      "policy_gate",
      "record_knowledge",
      "final",
    ]);
  });
});
