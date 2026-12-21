import type { TranscriptEntry } from "./agent-stream-mock";

export const MODES = [
  "Omega Autonomous",
  "Omega Read-Only Audit",
  "Omega Patch & Eval",
] as const;

export interface RunItem {
  id: string;
  title: string;
  status: "running" | "warning" | "success" | "error";
  group: "Today" | "Yesterday";
}

export interface DemoSubagent {
  id: string;
  name: string;
  role: string;
  tagline: string;
  backend: "omega-claude" | "tirion-gpt";
  task: string;
  briefLines: string[];
  state: "creating" | "running" | "done";
  progress: number;
  actionWord: string;
  liveEntries?: TranscriptEntry[];
}

export type TimelineStepKind = "read" | "think" | "todo" | "terminal" | "search" | "note";

export interface TimelineStep {
  id: string;
  kind: TimelineStepKind;
  label: string;
  subject?: string;
  meta?: string;
  detail: string;
}

export interface SwarmWave {
  index: number;
  reasoningSummary: string;
  reflection: string | null;
  agents: DemoSubagent[];
  status: "assigning" | "running" | "done";
}

export interface DemoTurn {
  id: string;
  liveRunId?: string;
  targetFolder: string;
  prompt: string;
  thinkingTitle: string;
  thinkingLines: string[];
  thinkingOpen: boolean;
  thinkingDone: boolean;
  leadText: string;
  timelineSteps: TimelineStep[];
  timelineVisibleCount: number;
  expandedStepId: string | null;
  visibleCount: number;
  swarmLeadText: string;
  swarmVisibleCount: number;
  swarmStatus: "assigning" | "running" | "done";
  subagents: DemoSubagent[];
  waves?: SwarmWave[];
  resumedFromTurnId?: string;
  resumeAfterWave?: number;
  expandedAgentId: string | null;
  pendingDecisions?: Array<{ id: string; title: string; reason: string; status: string }>;
}

export const INITIAL_RUNS: RunItem[] = [
  { id: "r1", title: "Optimize CANINE inference latency", status: "running", group: "Today" },
  { id: "r2", title: "Improve OOD F1 performance", status: "warning", group: "Today" },
  { id: "r3", title: "Investigate redundant encoder", status: "success", group: "Today" },
  { id: "r4", title: "Fix regression in eval_gate.py", status: "error", group: "Today" },
  { id: "r5", title: "Research alternative attention", status: "success", group: "Yesterday" },
];

export const SUGGESTED = [
  {
    title: "Optimize CANINE inference latency",
    subtitle: "investigate redundant 8x loop in src/model.py",
    prompt:
      "Investigate the redundant 8x loop in src/model.py and reduce inference latency without sacrificing F1.",
  },
  {
    title: "Improve OOD F1 performance",
    subtitle: "run ablation on tokenizer & eval_gate.py",
    prompt:
      "Run out-of-distribution ablation on tokenizer boundaries and validate with eval_gate.py.",
  },
  {
    title: "Fix evaluation pipeline regression",
    subtitle: "trace failing assertions in tests/test_eval.py",
    prompt:
      "Trace failing assertions in tests/test_eval.py and propose a minimal patch for approval.",
  },
];

export function buildMockThinkingLines(prompt: string): string[] {
  const short = prompt.length > 56 ? `${prompt.slice(0, 56)}…` : prompt;
  return [
    `Analyzing objective: "${short}"`,
    "Let me break this down into parallel subtasks:",
    "1. Inspect repository structure and locate target files",
    "2. Check protected paths (experiments/protocol.json, eval_gate.py)",
    "3. Spawn Tirion build worker in an isolated git worktree (Recipe 52)",
    "4. Run verification & compare before/after metrics",
  ];
}

export function buildMockTimelineSteps(prompt: string): TimelineStep[] {
  const short = prompt.length > 44 ? `${prompt.slice(0, 44)}…` : prompt;
  return [
    {
      id: "st-read-proto",
      kind: "read",
      label: "Read",
      subject: "experiments/protocol.json",
      detail: "Protected paths confirmed: experiments/protocol.json, experiments/eval_gate.py. Primary metrics: seen_f1, ood_f1, latency_ms.",
    },
    {
      id: "st-think-1",
      kind: "think",
      label: "Think",
      detail: `Decomposing "${short}" into isolated diagnosis, literature check, worktree edit, and independent verification.`,
    },
    {
      id: "st-todo",
      kind: "todo",
      label: "Write Todo",
      detail: "1. Diagnose src/model.py latency & shift collapse\n2. Check L2 / standardization literature\n3. Patch in Recipe 52 git worktree\n4. Verify metrics & protected paths",
    },
    {
      id: "st-term-git",
      kind: "terminal",
      label: "Execute Terminal",
      subject: "Inspect repository status & branch",
      detail: "$ git status --short\nclean working tree on main · ready for isolated Recipe 52 worktree.",
    },
    {
      id: "st-search",
      kind: "search",
      label: "Search",
      subject: "Covariate shift & L2 generalization for SGD",
      meta: "39 results",
      detail: "Reviewed 39 sources on training-only z-score standardization, L2 weight decay, and gradient clipping under covariate shift.",
    },
    {
      id: "st-note",
      kind: "note",
      label: "Analyzing ShiftClassifier bottleneck and spawning parallel specialists…",
      detail: "Preparing structured briefs for 4 ephemeral specialists. Omega keeps orchestration; Tirion handles isolated edits.",
    },
  ];
}

export function buildMockSubagents(readOnly: boolean): DemoSubagent[] {
  return [
    {
      id: "diag",
      name: "Diagnostician",
      role: "Root-cause & latency scout",
      tagline: "Isolate the bottleneck before any edit",
      backend: "omega-claude",
      task: "Reads target code, isolates bottlenecks, and proposes a falsifiable plan.",
      briefLines: [
        "Inspect ShiftClassifier in src/model.py and locate the primary latency & OOD collapse root causes.",
        "Please provide:",
        "1. Exact lines causing redundant inference overhead",
        "2. Statistical diagnosis of covariate shift failure",
        "3. Minimal falsifiable intervention plan for Tirion",
      ],
      state: "creating",
      progress: 0,
      actionWord: "Queued",
    },
    {
      id: "scout",
      name: "Literature Scout",
      role: "Paper Analyzer",
      tagline: "Evidence over guesswork",
      backend: "omega-claude",
      task: "Searches covariate-shift and L2/IRM papers for transferable fixes.",
      briefLines: [
        "Find and analyze domain-generalization techniques applicable to low-dimensional shifted tabular models.",
        "Please provide:",
        "1. Citation details (authors, arXiv link, year)",
        "2. Core problem addressed & key assumptions",
        "3. Transferable technique (e.g., L2 decay, IRM, standardization)",
      ],
      state: "creating",
      progress: 0,
      actionWord: "Queued",
    },
    {
      id: "worker",
      name: "Tirion",
      role: readOnly ? "Read-only code inspector" : "Isolated worktree implementer",
      tagline: readOnly ? "Read carefully, touch nothing" : "Surgical edits inside isolated worktrees",
      backend: "tirion-gpt",
      task: readOnly
        ? "Inspects src/model.py and summarizes findings without modifying files."
        : "Edits src/model.py in a Recipe 52 git worktree and removes the 8x loop.",
      briefLines: readOnly
        ? [
            "Read src/model.py without making any file edits.",
            "Please provide:",
            "1. Function-by-function summary",
            "2. Known bugs and performance bottlenecks",
            "3. Confirmation that git status is clean",
          ]
        : [
            "Implement the approved fix inside an isolated Recipe 52 git worktree.",
            "Please provide:",
            "1. Remove the redundant 8x inner loop in predict_proba()",
            "2. Add training-only feature standardization + L2 decay",
            "3. Keep experiments/protocol.json & eval_gate.py untouched",
          ],
      state: "creating",
      progress: 0,
      actionWord: "Queued",
    },
    {
      id: "verifier",
      name: "Verifier",
      role: "Eval Gate & Policy Auditor",
      tagline: "Zero unverified claims",
      backend: "tirion-gpt",
      task: "Runs python src/train.py and eval_gate.py and confirms protected files are untouched.",
      briefLines: [
        "Independently verify the patched worktree before any merge into main.",
        "Please provide:",
        "1. Before/after seen_f1, ood_f1, and latency_ms",
        "2. Protected-path diff check & secret scan result",
        "3. Pass/fail recommendation for human review",
      ],
      state: "creating",
      progress: 0,
      actionWord: "Queued",
    },
  ];
}
