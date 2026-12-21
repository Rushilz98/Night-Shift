export type TranscriptEntry =
  | {
      id: string;
      type: "thought";
      label: string;
      lines: string[];
    }
  | {
      id: string;
      type: "text";
      content: string;
    }
  | {
      id: string;
      type: "tool";
      kind: "READ" | "EDIT" | "SHELL" | "WEB" | "DOWNLOAD";
      label: string;
      meta?: string;
      output?: string;
      diff?: string[];
    };

export function getTranscriptForAgent(agentId: string): TranscriptEntry[] {
  if (agentId === "diag") {
    return [
      {
        id: "d0",
        type: "thought",
        label: "Thought for 2s",
        lines: [
          "Goal: locate the latency bottleneck and OOD shift collapse in ShiftClassifier.",
          "Inspect src/model.py first, then capture baseline metrics without touching experiments/.",
        ],
      },
      {
        id: "d1",
        type: "text",
        content: "I'll inspect `src/model.py` first to see what `ShiftClassifier` is doing during training and inference.",
      },
      {
        id: "d2",
        type: "tool",
        kind: "READ",
        label: "Read src/model.py",
        meta: "lines 1–68",
        output: "class ShiftClassifier:\n  def fit(self, xs, ys): # unscaled SGD, no L2\n  def predict_proba(self, x): # for _ in range(8): temp = w * xi",
      },
      {
        id: "d3",
        type: "text",
        content: "Found two issues right away: a redundant 8× inner loop in `predict_proba()` and unscaled, unregularized SGD. Running the baseline eval gate next to measure exact numbers.",
      },
      {
        id: "d4",
        type: "tool",
        kind: "SHELL",
        label: "Ran python experiments/eval_gate.py",
        meta: "exit 0 · 0.3s",
        output: '{"seen_f1": 0.9808, "ood_f1": 0.0201, "latency_ms": 0.893, "train_ms": 8.22}',
      },
      {
        id: "d5",
        type: "text",
        content: "Baseline confirmed (`seen_f1 = 0.9808`, `ood_f1 = 0.0201`, `latency_ms = 0.893`). Handing the exact root-cause diagnosis to Literature Scout and Tirion.",
      },
    ];
  }

  if (agentId === "scout") {
    return [
      {
        id: "s0",
        type: "thought",
        label: "Thought for 3s",
        lines: [
          "The model memorizes nuisance feature[1] and gets dominated by feature[2]'s ~100× scale.",
          "Check domain-generalization / regularization literature for simple transferable fixes.",
        ],
      },
      {
        id: "s1",
        type: "text",
        content: "Searching for lightweight regularization and scaling approaches that hold up under covariate shift.",
      },
      {
        id: "s2",
        type: "tool",
        kind: "WEB",
        label: "Searched web for \"covariate shift spurious feature L2 regularization\"",
        meta: "6 results",
        output: "1. Arjovsky et al. — Invariant Risk Minimization\n2. Z-score standardization + L2 weight decay on shifted tabular benchmarks\n3. Gradient clipping for stable SGD under heavy-tailed features",
      },
      {
        id: "s3",
        type: "tool",
        kind: "DOWNLOAD",
        label: "Fetched paper notes & citation metadata",
        meta: "arxiv:2106.03890 · 2.4 MB",
        output: "Cached to .hypo/knowledge/techniques.json",
      },
      {
        id: "s4",
        type: "text",
        content: "Recommended minimal transfer: fit z-score standardization inside `ShiftClassifier.fit()`, reuse those exact means/stds in `predict_proba()`, add L2 decay (`λ=0.01` baseline; `λ≈0.3` candidate sweep), and clip gradients at `±5.0`.",
      },
    ];
  }

  if (agentId === "worker") {
    return [
      {
        id: "w0",
        type: "thought",
        label: "Thought for 2s",
        lines: [
          "Create an isolated git worktree so main stays untouched.",
          "Apply the minimal patch to src/model.py only — never edit experiments/protocol.json or eval_gate.py.",
        ],
      },
      {
        id: "w1",
        type: "text",
        content: "Setting up an isolated Recipe 52 git worktree before making any edits.",
      },
      {
        id: "w2",
        type: "tool",
        kind: "SHELL",
        label: "Created worktree hypo/swarm-c1-model-fix-implementer",
        meta: "exit 0",
        output: "tmp/fake-repo/.worktrees/swarm-c1-model-fix-implementer",
      },
      {
        id: "w3",
        type: "text",
        content: "Removing the redundant 8× inner loop and adding training-only z-score scaling, L2 weight decay, and gradient clipping in `src/model.py`.",
      },
      {
        id: "w4",
        type: "tool",
        kind: "EDIT",
        label: "Edited src/model.py",
        meta: "+17 -9",
        diff: [
          "- for w, xi in zip(self.weights, x):",
          "-     for _ in range(8): temp = w * xi",
          "-     total += temp",
          "+ x_norm = [(x[j] - self.means[j]) / self.stds[j] for j in range(len(x))]",
          "+ for w, xi in zip(self.weights, x_norm):",
          "+     total += w * xi",
        ],
      },
      {
        id: "w5",
        type: "text",
        content: "Patch applied. Running unit tests inside the worktree to verify nothing regressed.",
      },
      {
        id: "w6",
        type: "tool",
        kind: "SHELL",
        label: "Ran python -m pytest tests/test_model.py",
        meta: "exit 0 · 0.14s",
        output: "4 passed in 0.14s",
      },
      {
        id: "w7",
        type: "text",
        content: "All tests pass and protected files are untouched. Passing branch `hypo/swarm-c1-model-fix-implementer` to Verifier.",
      },
    ];
  }

  return [
    {
      id: "v0",
      type: "thought",
      label: "Thought for 1s",
      lines: [
        "Independently verify the patched worktree — never trust self-reported numbers.",
        "Check dataset split checksum, train, run eval_gate.py, and scan protected paths.",
      ],
    },
    {
      id: "v1",
      type: "text",
      content: "Pulling the OOD evaluation split and checking its SHA-256 hash against `experiments/protocol.json`.",
    },
    {
      id: "v2",
      type: "tool",
      kind: "DOWNLOAD",
      label: "Downloaded shift-eval-v2.parquet",
      meta: "14.8 MB · verified",
      output: "SHA-256 matches protocol.json",
    },
    {
      id: "v3",
      type: "text",
      content: "Hash matches. Running training and the eval gate on the patched worktree.",
    },
    {
      id: "v4",
      type: "tool",
      kind: "SHELL",
      label: "Ran python src/train.py && python experiments/eval_gate.py",
      meta: "exit 0",
      output: "seen_f1: 0.9808 -> 0.9967 | ood_f1: 0.0201 -> 0.1639 | latency_ms: 0.893 -> 0.214",
    },
    {
      id: "v5",
      type: "tool",
      kind: "READ",
      label: "Verified protected-path & secret policy gate",
      meta: "passed",
      output: "experiments/protocol.json & eval_gate.py untouched · 0 secrets · SonarQube: deferred",
    },
    {
      id: "v6",
      type: "text",
      content: "Independent verification passed: **Seen F1** `0.9808 → 0.9967`, **OOD F1** `0.0201 → 0.1639` (+8×), and **latency** `0.893ms → 0.214ms`. Ready for human review & merge.",
    },
  ];
}
