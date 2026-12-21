"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { CodeBlock } from "./CodeBlock";
import { ChatChart, parseChartSpec } from "./ChatChart";

interface ChatMarkdownProps {
  text: string;
  className?: string;
}

/**
 * Convert LaTeX delimiters emitted by LLMs (\[ ... \] and \( ... \)) into
 * remark-math compatible $$ ... $$ and $ ... $ while leaving fenced/inline code untouched.
 */
function normalizeMathDelimiters(input: string): string {
  const segments = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr: string) => `\n$$\n${expr.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, expr: string) => `$${expr.trim()}$`);
    })
    .join("");
}

export function ChatMarkdown({ text, className = "" }: ChatMarkdownProps) {
  const normalized = normalizeMathDelimiters(text);

  return (
    <div
      className={`chat-markdown flex flex-col gap-2 text-[15px] text-text-primary leading-[1.7] break-words ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, trust: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className="text-[17px] font-semibold text-text-primary mt-2">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-[15px] font-semibold text-text-primary mt-1.5">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-[13.5px] font-medium text-text-primary mt-1">{children}</h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => (
            <ul className="list-disc pl-5 flex flex-col gap-1 marker:text-text-secondary">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 flex flex-col gap-1 marker:text-text-secondary">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold text-text-primary">{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-white/[0.15] pl-3 text-text-secondary">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 text-text-primary hover:opacity-80"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-surface my-1">
              <table className="w-full text-left border-collapse font-mono text-[11.5px]">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-white/[0.08] bg-surface-secondary/60 text-text-secondary">
              {children}
            </thead>
          ),
          th: ({ children }) => <th className="px-3 py-1.5 font-medium">{children}</th>,
          tr: ({ children }) => (
            <tr className="border-b border-white/[0.05] last:border-0 text-text-primary/90">
              {children}
            </tr>
          ),
          td: ({ children }) => <td className="px-3 py-1.5 tabular-nums">{children}</td>,
          code: ({ className: codeClass, children }) => {
            const match = /language-([\w-]+)/.exec(codeClass || "");
            const raw = String(children ?? "").replace(/\n$/, "");
            if (match?.[1] === "chart") {
              const spec = parseChartSpec(raw);
              if (spec) return <ChatChart spec={spec} />;
            }
            const isBlock = Boolean(match) || raw.includes("\n");
            if (isBlock) {
              return <CodeBlock code={raw} label={match?.[1] ? `code.${match[1]}` : undefined} />;
            }
            return (
              <code className="inline-block whitespace-nowrap align-baseline rounded bg-surface-secondary border border-white/[0.08] px-1.5 py-px font-mono text-[11px] leading-[1.35] text-text-primary">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
