import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

export interface ManagedWorktree {
  id: string;
  branch: string;
  path: string;
  baseRef: string;
  repoRoot: string;
}

export function resolveGitBin(): string {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Git\\cmd\\git.exe",
          "C:\\Program Files\\Git\\bin\\git.exe",
          "C:\\Program Files (x86)\\Git\\cmd\\git.exe",
        ]
      : ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return process.platform === "win32" ? "git.exe" : "/usr/bin/git";
}

function sanitizeId(raw: string): string {
  let cleaned = raw.toLowerCase().replaceAll(/[^a-z0-9-_]+/g, "-");
  while (cleaned.startsWith("-")) cleaned = cleaned.slice(1);
  while (cleaned.endsWith("-")) cleaned = cleaned.slice(0, -1);
  if (!cleaned) {
    throw new Error(`Invalid worktree id: "${raw}"`);
  }
  return cleaned;
}

/**
 * Manages isolated git worktrees under `<repoRoot>/.worktrees/` so Tirion workers
 * never mutate the main branch directly before Omega policy + eval gates pass.
 */
export class WorktreeManager {
  private readonly repoRoot: string;
  private readonly worktreesDir: string;

  constructor(repoRoot: string, worktreesDir?: string) {
    this.repoRoot = resolve(repoRoot);
    this.worktreesDir = resolve(worktreesDir ?? join(this.repoRoot, ".worktrees"));
  }

  private git(args: string[], cwd = this.repoRoot): string {
    return execFileSync(resolveGitBin(), args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }

  getHeadCommit(cwd = this.repoRoot): string {
    return this.git(["rev-parse", "HEAD"], cwd);
  }

  /**
   * Creates a new detached-safe branch + worktree rooted at `baseRef` (default: `HEAD`).
   */
  create(taskId: string, baseRef = "HEAD"): ManagedWorktree {
    const baseId = sanitizeId(taskId);
    let id = baseId;
    let branch = `hypo/${id}`;
    let targetPath = join(this.worktreesDir, id);

    if (!existsSync(this.worktreesDir)) {
      mkdirSync(this.worktreesDir, { recursive: true });
    }
    if (existsSync(targetPath) || this.branchExists(branch)) {
      id = `${baseId}-${Date.now().toString(36).slice(-5)}`;
      branch = `hypo/${id}`;
      targetPath = join(this.worktreesDir, id);
    }

    const resolvedBase = this.git(["rev-parse", baseRef]);
    // Disable autocrlf on worktree checkout so Windows line-ending conversion never
    // falsely flags untouched protected files as modified during patch-policy-eval.
    this.git(["-c", "core.autocrlf=false", "worktree", "add", "-b", branch, targetPath, resolvedBase]);

    return {
      id,
      branch,
      path: targetPath,
      baseRef: resolvedBase,
      repoRoot: this.repoRoot,
    };
  }

  private branchExists(branch: string): boolean {
    try {
      this.git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Lists changed and untracked files relative to the worktree root.
   */
  getChangedFiles(worktreePath: string): string[] {
    const output = this.git(["status", "--porcelain=v1"], worktreePath);
    if (!output) {
      return [];
    }
    return output
      .split(/\r?\n/)
      .filter((line) => line.length >= 4)
      .map((line) => {
        const rawPath = line.slice(3).trim();
        const arrowIdx = rawPath.indexOf(" -> ");
        return (arrowIdx === -1 ? rawPath : rawPath.slice(arrowIdx + 4)).replaceAll("\\", "/");
      });
  }

  /**
   * Removes a managed worktree (and optionally deletes its temporary branch).
   */
  remove(worktree: ManagedWorktree, options: { deleteBranch?: boolean; force?: boolean } = {}): void {
    const args = ["worktree", "remove"];
    if (options.force ?? true) {
      args.push("--force");
    }
    args.push(worktree.path);

    if (existsSync(worktree.path)) {
      try {
        this.git(args);
      } catch {
        rmSync(worktree.path, { recursive: true, force: true });
        this.git(["worktree", "prune"]);
      }
    }

    if (options.deleteBranch ?? false) {
      try {
        this.git(["branch", "-D", worktree.branch]);
      } catch {
        // Branch may already be merged or removed externally.
      }
    }
  }
}
