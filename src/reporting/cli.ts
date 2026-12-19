import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DecisionStore } from "../engine/decision-store.js";
import { loadMorningReportData } from "./data-loader.js";
import { renderMorningReportHtml } from "./html.js";
import { renderMorningReportMarkdown } from "./markdown.js";

export interface GeneratedReportPaths {
  markdownPath: string;
  htmlPath: string;
}

/**
 * Generates both `morning-report.md` and standalone interactive `morning-report.html`.
 */
export function generateMorningReports(
  sourceDir: string,
  outDir: string,
  options: { title?: string } = {},
): GeneratedReportPaths {
  const data = loadMorningReportData(sourceDir, options);
  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
  }
  const markdownPath = join(outDir, "morning-report.md");
  const htmlPath = join(outDir, "morning-report.html");
  writeFileSync(markdownPath, renderMorningReportMarkdown(data), "utf8");
  writeFileSync(htmlPath, renderMorningReportHtml(data), "utf8");
  return { markdownPath, htmlPath };
}

function readFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) {
    return undefined;
  }
  return args[idx + 1];
}

function runCli(): void {
  const argv = process.argv.slice(2);
  const cmd = argv[0] ?? "status";
  const sourceDir = resolve(readFlag(argv, "--dir") ?? process.cwd());
  const outDir = resolve(readFlag(argv, "--out") ?? join(sourceDir, "reports"));
  const note = readFlag(argv, "--note") ?? "";

  if (cmd === "status") {
    const data = loadMorningReportData(sourceDir);
    console.log(JSON.stringify(data.stats, null, 2));
    return;
  }

  if (cmd === "report") {
    const title = readFlag(argv, "--title");
    const paths = generateMorningReports(sourceDir, outDir, { title });
    console.log(`Generated Morning Report:\n  Markdown: ${paths.markdownPath}\n  HTML:     ${paths.htmlPath}`);
    return;
  }

  const decisions = new DecisionStore(join(sourceDir, "state", "decisions.json"));

  if (cmd === "decisions") {
    const list = decisions.listAll();
    if (list.length === 0) {
      console.log("No decision requests recorded.");
      return;
    }
    for (const d of list) {
      console.log(`[${d.status}] ${d.id} (${d.reason}) — ${d.title}`);
      console.log(`  Options: ${d.options.join(" | ")}`);
      if (d.recommendation) console.log(`  Recommended: ${d.recommendation}`);
      if (d.humanResponse) console.log(`  Response: ${d.humanResponse}`);
    }
    return;
  }

  if (cmd === "approve" || cmd === "reject" || cmd === "steer") {
    const id = argv[1];
    if (!id) {
      console.error(`Usage: npm run hypo -- ${cmd} <decisionId> --note "..." [--dir <path>]`);
      process.exit(1);
    }
    const statusMap = {
      approve: "approved",
      reject: "rejected",
      steer: "steered",
    } as const;
    const updated = decisions.resolve(id, statusMap[cmd], note || `${cmd}d via CLI`);
    console.log(`Updated ${updated.id} -> ${updated.status} (${updated.humanResponse})`);
    return;
  }

  console.error("Commands: status | report | decisions | approve <id> | reject <id> | steer <id>");
  process.exit(1);
}

const isDirectExec = process.argv[1]?.replaceAll("\\", "/").endsWith("/reporting/cli.ts");
if (isDirectExec) {
  runCli();
}
