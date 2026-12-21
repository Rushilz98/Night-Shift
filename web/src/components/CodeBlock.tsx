"use client";

import { Highlight, themes } from "prism-react-renderer";

interface CodeBlockProps {
  code: string;
  label?: string;
  kind?: "READ" | "EDIT" | "SHELL" | "WEB" | "DOWNLOAD";
}

function detectLanguage(label = "", kind?: CodeBlockProps["kind"], code = ""): string {
  const lower = label.toLowerCase();
  if (lower.endsWith(".py") || lower.includes(".py ")) return "python";
  if (lower.endsWith(".json") || lower.includes(".json ")) return "json";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".js") || lower.endsWith(".jsx")) return "jsx";
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".toml") || lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if (lower.endsWith(".css")) return "css";
  if (kind === "SHELL") return "bash";
  const trimmed = code.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (/^(def |class |import |from )/.test(trimmed)) return "python";
  return "typescript";
}

export function CodeBlock({ code, label, kind }: CodeBlockProps) {
  const language = detectLanguage(label, kind, code);

  return (
    <Highlight theme={themes.vsDark} code={code.replace(/\n$/, "")} language={language}>
      {({ style, tokens, getLineProps, getTokenProps }) => (
        <pre
          style={{ ...style, backgroundColor: "transparent" }}
          className="mt-1 ml-5 max-h-[380px] overflow-auto rounded-lg border border-border-subtle bg-[#141414] px-3 py-2.5 font-mono text-[11.5px] leading-5"
        >
          {tokens.map((line, i) => (
            <div key={i} {...getLineProps({ line })}>
              {line.map((token, key) => (
                <span key={key} {...getTokenProps({ token })} />
              ))}
            </div>
          ))}
        </pre>
      )}
    </Highlight>
  );
}
