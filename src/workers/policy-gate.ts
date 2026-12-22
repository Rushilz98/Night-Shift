import { execFileSync } from "node:child_process";
import { resolveGitBin } from "./worktree.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface PatchPolicyOptions {
  protectedPaths: string[];
  maxFiles?: number;
  maxInsertions?: number;
  baseRef?: string;
}

export interface PatchPolicyFinding {
  code: "protected_path" | "max_files" | "max_insertions" | "potential_secret" | "omega_policy_failed";
  path?: string;
  message: string;
}

export interface PatchPolicyResult {
  passed: boolean;
  changedFiles: string[];
  insertions: number;
  findings: PatchPolicyFinding[];
  omegaPatchRecordId?: string;
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "OpenAI/Anthropic API key prefix", regex: /\b(?:sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,})\b/ },
  { label: "GitHub token", regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: "Private key block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

function normalizePath(value: string): string {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

function matchesProtectedPattern(filePath: string, pattern: string): boolean {
  const normFile = normalizePath(filePath).toLowerCase();
  const normPattern = normalizePath(pattern).toLowerCase();
  if (normPattern.endsWith("/")) {
    return normFile.startsWith(normPattern);
  }
  if (normPattern.includes("*")) {
    const escaped = normPattern
      .replaceAll(/[.+^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", ".*");
    return new RegExp(`^${escaped}$`).test(normFile);
  }
  return normFile === normPattern || normFile.startsWith(`${normPattern}/`);
}

function listChangedAndUntrackedFiles(workspaceDir: string, baseRef?: string): string[] {
  const tracked = baseRef
    ? execFileSync(resolveGitBin(), ["diff", "--name-only", baseRef], {
        cwd: workspaceDir,
        encoding: "utf8",
      })
    : execFileSync(resolveGitBin(), ["diff", "--name-only"], {
        cwd: workspaceDir,
        encoding: "utf8",
      });

  const untracked = execFileSync(resolveGitBin(), ["ls-files", "--others", "--exclude-standard"], {
    cwd: workspaceDir,
    encoding: "utf8",
  });

  const files = new Set<string>();
  for (const raw of `${tracked}\n${untracked}`.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed) {
      files.add(normalizePath(trimmed));
    }
  }
  return [...files].sort((a, b) => a.localeCompare(b));
}

function countInsertions(workspaceDir: string, changedFiles: string[], baseRef?: string): number {
  const numstatArgs = baseRef ? ["diff", "--numstat", baseRef] : ["diff", "--numstat"];
  const output = execFileSync(resolveGitBin(), numstatArgs, {
    cwd: workspaceDir,
    encoding: "utf8",
  });

  let insertions = 0;
  const seenTracked = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const parts = line.split("\t");
    if (parts.length < 3) {
      continue;
    }
    const added = Number.parseInt(parts[0] ?? "0", 10);
    if (Number.isFinite(added)) {
      insertions += added;
    }
    seenTracked.add(normalizePath(parts[2] ?? ""));
  }

  for (const relPath of changedFiles) {
    if (seenTracked.has(relPath)) {
      continue;
    }
    const fullPath = join(workspaceDir, relPath);
    if (!existsSync(fullPath)) {
      continue;
    }
    const content = readFileSync(fullPath, "utf8");
    insertions += content.split(/\r?\n/).length;
  }

  return insertions;
}

function scanChangedFilesForSecrets(workspaceDir: string, changedFiles: string[]): PatchPolicyFinding[] {
  const findings: PatchPolicyFinding[] = [];
  for (const relPath of changedFiles) {
    const fullPath = join(workspaceDir, relPath);
    if (!existsSync(fullPath)) {
      continue;
    }
    const content = readFileSync(fullPath, "utf8");
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(content)) {
        findings.push({
          code: "potential_secret",
          path: relPath,
          message: `Detected potential secret (${pattern.label}) in ${relPath}`,
        });
      }
    }
  }
  return findings;
}

/**
 * Deterministic local defense-in-depth patch policy check.
 * Enforces protected paths (e.g. eval scripts, splits, protocols), diff caps, and secret scans.
 */
export function evaluatePatchPolicy(
  workspaceDir: string,
  options: PatchPolicyOptions,
): PatchPolicyResult {
  const changedFiles = listChangedAndUntrackedFiles(workspaceDir, options.baseRef);
  const insertions = countInsertions(workspaceDir, changedFiles, options.baseRef);
  const findings: PatchPolicyFinding[] = [];

  for (const filePath of changedFiles) {
    for (const pattern of options.protectedPaths) {
      if (matchesProtectedPattern(filePath, pattern)) {
        findings.push({
          code: "protected_path",
          path: filePath,
          message: `Modified protected path "${filePath}" (matched rule "${pattern}")`,
        });
      }
    }
  }

  if (options.maxFiles !== undefined && changedFiles.length > options.maxFiles) {
    findings.push({
      code: "max_files",
      message: `Changed ${changedFiles.length} files, exceeding maxFiles=${options.maxFiles}`,
    });
  }

  if (options.maxInsertions !== undefined && insertions > options.maxInsertions) {
    findings.push({
      code: "max_insertions",
      message: `Inserted ${insertions} lines, exceeding maxInsertions=${options.maxInsertions}`,
    });
  }

  findings.push(...scanChangedFilesForSecrets(workspaceDir, changedFiles));

  return {
    passed: findings.length === 0,
    changedFiles,
    insertions,
    findings,
  };
}

/**
 * Resolves the Omega CLI executable safely without `shell: true`.
 * On Windows npm installs `omega.cmd` pointing at `@future-agi/omega/omega-launch.cjs`.
 */
function resolveOmegaInvocation(omegaCommand?: string): { bin: string; prefixArgs: string[] } {
  if (omegaCommand && omegaCommand !== "omega") {
    return { bin: omegaCommand, prefixArgs: [] };
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? "";
    const launchPath = join(appData, "npm", "node_modules", "@future-agi", "omega", "omega-launch.cjs");
    if (existsSync(launchPath)) {
      return { bin: process.execPath, prefixArgs: [launchPath] };
    }
  }
  return { bin: omegaCommand ?? "omega", prefixArgs: [] };
}

/**
 * Runs Omega's native `delegated-work patch-capture` + `patch-policy-eval --check`
 * to record tamper-evident policy receipts in `.omega/delegated-work.json`.
 */
export function runOmegaPatchGate(
  workspaceDir: string,
  options: PatchPolicyOptions & { storePath?: string; omegaCommand?: string },
): PatchPolicyResult {
  const local = evaluatePatchPolicy(workspaceDir, options);
  const { bin: omegaBin, prefixArgs } = resolveOmegaInvocation(options.omegaCommand);
  const storePath = options.storePath ?? join(workspaceDir, ".omega", "delegated-work.json");

  const captureArgs = [
    ...prefixArgs,
    "delegated-work",
    "patch-capture",
    "--workspace",
    workspaceDir,
    "--store",
    storePath,
    "--json",
  ];
  if (options.baseRef) {
    captureArgs.push("--patch-base", options.baseRef);
  }

  const captureRaw = execFileSync(omegaBin, captureArgs, {
    cwd: workspaceDir,
    encoding: "utf8",
  });
  const captureJson = JSON.parse(captureRaw) as {
    record?: { recordId?: string; id?: string };
    recordId?: string;
    patchRecordId?: string;
    id?: string;
  };
  const patchRecordId =
    captureJson.patchRecordId ??
    captureJson.recordId ??
    captureJson.record?.recordId ??
    captureJson.record?.id ??
    captureJson.id;

  if (!patchRecordId) {
    return {
      ...local,
      passed: false,
      findings: [
        ...local.findings,
        {
          code: "omega_policy_failed",
          message: "Omega patch-capture did not return a patchRecordId.",
        },
      ],
    };
  }

  const evalArgs = [
    ...prefixArgs,
    "delegated-work",
    "patch-policy-eval",
    patchRecordId,
    "--store",
    storePath,
    "--check",
    "--json",
  ];
  if (options.maxFiles !== undefined) {
    evalArgs.push("--max-files", String(options.maxFiles));
  }
  if (options.maxInsertions !== undefined) {
    evalArgs.push("--max-insertions", String(options.maxInsertions));
  }
  for (const pattern of options.protectedPaths) {
    evalArgs.push("--protected-path", pattern);
  }

  let omegaPassed = true;
  const omegaFindings: PatchPolicyFinding[] = [];
  try {
    execFileSync(omegaBin, evalArgs, {
      cwd: workspaceDir,
      encoding: "utf8",
    });
  } catch (error) {
    omegaPassed = false;
    const err = error as { stdout?: string; stderr?: string; message?: string };
    omegaFindings.push({
      code: "omega_policy_failed",
      message: (err.stdout || err.stderr || err.message || "Omega patch-policy-eval rejected patch").slice(0, 400),
    });
  }

  return {
    ...local,
    passed: local.passed && omegaPassed,
    findings: [...local.findings, ...omegaFindings],
    omegaPatchRecordId: patchRecordId,
  };
}
