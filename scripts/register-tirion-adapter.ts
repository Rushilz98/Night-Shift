import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  createOmegaDelegatedWorkerAdapterManifest,
  delegatedWorkerAdapterManifestToJson,
} from "@future-agi/omega-core";

const outputPath = join(process.cwd(), "omega", "adapters", "tirion.adapter.json");
mkdirSync(dirname(outputPath), { recursive: true });

const manifest = createOmegaDelegatedWorkerAdapterManifest({
  adapterId: "tirion-gpt-6-luna",
  name: "Tirion Coding Worker (GPT 6 Luna)",
  runtimeKind: "code_worker",
  mode: "single_command",
  command: "tirion",
  args: [
    "--build-base-model",
    "gpt-6-luna",
    "--mode",
    "build",
    "--format",
    "jsonl",
    "--prompt-permission-mode",
    "allow-and-record",
    "--ephemeral",
  ],
  taskDelivery: "args",
  taskArgFlag: "--prompt",
  subagentRuntime: "code-agent",
  timeoutMs: 300_000,
  roles: ["implementer", "reviewer", "researcher"],
  capabilityRefs: ["code_edit", "code_review", "test_execution", "shell"],
  envVarRefs: ["OPENAI_API_KEY", "TIRION_OPENAI_KEY"],
  secretRefs: ["OPENAI_API_KEY", "TIRION_OPENAI_KEY"],
  supportsStreaming: true,
  supportsResume: false,
  supportsReview: true,
  evidenceContract: {
    transcriptPolicy: "redacted_replay_ref",
    releaseGate: "delegated_work_evidence",
    reviewRequired: true,
    mergeRequired: true,
    restCycleRequired: true,
    expectedEvidence: [
      "tirion_jsonl_stream",
      "patch_capture",
      "patch_policy_eval",
      "code_review_receipt",
    ],
  },
  metadata: {
    project: "Project-Hypo",
    provider: "openai",
    model: "gpt-6-luna",
  },
});

writeFileSync(
  outputPath,
  `${JSON.stringify(delegatedWorkerAdapterManifestToJson(manifest), null, 2)}\n`,
  "utf8",
);

console.log(`Wrote ${outputPath} (fingerprint=${manifest.fingerprint})`);
