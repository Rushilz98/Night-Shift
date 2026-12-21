"use client";

interface ChatMarkdownProps {
  text: string;
  className?: string;
}

function renderInline(line: string) {
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="inline-block whitespace-nowrap align-baseline rounded bg-surface-secondary border border-white/[0.08] px-1.5 py-px font-mono text-[11px] leading-[1.35] text-text-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-text-primary">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function ChatMarkdown({ text, className = "" }: ChatMarkdownProps) {
  const rawLines = text.split(/\r?\n/);
  const blocks: Array<
    | { type: "p"; text: string }
    | { type: "ul"; items: string[] }
    | { type: "table"; headers: string[]; rows: string[][] }
  > = [];

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (
      line.startsWith("|") &&
      line.endsWith("|") &&
      i + 1 < rawLines.length &&
      /^\|[\s:-]+\|/.test(rawLines[i + 1].trim())
    ) {
      const headers = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < rawLines.length) {
        const r = rawLines[i].trim();
        if (!r.startsWith("|") || !r.endsWith("|")) break;
        rows.push(
          r
            .slice(1, -1)
            .split("|")
            .map((c) => c.trim()),
        );
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Bullet list block
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < rawLines.length && /^[-*]\s+/.test(rawLines[i].trim())) {
        items.push(rawLines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    blocks.push({ type: "p", text: line });
    i += 1;
  }

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {blocks.map((block, bi) => {
        if (block.type === "ul") {
          return (
            <ul key={bi} className="flex flex-col gap-1 pl-1">
              {block.items.map((item, ii) => (
                <li key={ii} className="flex items-start gap-2 leading-relaxed">
                  <span className="mt-2 w-1 h-1 rounded-full bg-text-secondary shrink-0" />
                  <span className="min-w-0 break-words">{renderInline(item)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "table") {
          return (
            <div key={bi} className="overflow-x-auto rounded-lg border border-white/[0.08] bg-surface">
              <table className="w-full text-left border-collapse font-mono text-[11.5px]">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-surface-secondary/60 text-text-secondary">
                    {block.headers.map((h, hi) => (
                      <th key={hi} className="px-3 py-1.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-white/[0.05] last:border-0 text-text-primary/90">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-3 py-1.5 tabular-nums">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={bi} className="leading-relaxed break-words">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
