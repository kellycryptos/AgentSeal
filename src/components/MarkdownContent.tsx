import type { ReactNode } from "react";

interface MarkdownContentProps {
  content: string;
  variant?: "answer" | "reasoning";
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="break-words rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.88em] text-zinc-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key++} className="italic text-zinc-200">
          {token.slice(1, -1)}
        </em>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function MarkdownContent({
  content,
  variant = "answer",
}: MarkdownContentProps) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  const isReasoning = variant === "reasoning";
  const textTone = isReasoning
    ? "text-xs leading-relaxed text-zinc-300"
    : "text-sm leading-relaxed text-zinc-200";

  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={key++}
          className="overflow-x-auto rounded-lg border border-white/10 bg-[#090a0d] p-3 font-mono text-xs text-zinc-200"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingClass =
        level === 1
          ? "text-base font-semibold tracking-tight text-white"
          : level === 2
            ? "text-sm font-semibold tracking-tight text-white"
            : "text-xs font-semibold uppercase tracking-wider text-zinc-300";
      blocks.push(
        <h3 key={key++} className={`${headingClass} pt-1`}>
          {renderInline(headingText)}
        </h3>
      );
      i++;
      continue;
    }

    // Ordered list (preserve start number across interrupted sections and allow blank lines)
    const firstOrderedMatch = trimmed.match(/^(\d+)\.\s+/);
    if (firstOrderedMatch) {
      const startNumber = Number(firstOrderedMatch[1]);
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (/^\d+\.\s+/.test(cur)) {
          items.push(cur.replace(/^\d+\.\s+/, ""));
          i++;
          continue;
        }
        if (cur === "") {
          let nextNonEmpty = i + 1;
          while (nextNonEmpty < lines.length && lines[nextNonEmpty].trim() === "") {
            nextNonEmpty++;
          }
          if (
            nextNonEmpty < lines.length &&
            /^\d+\.\s+/.test(lines[nextNonEmpty].trim())
          ) {
            i = nextNonEmpty;
            continue;
          }
        }
        break;
      }
      blocks.push(
        <ol
          key={key++}
          start={startNumber}
          className={`list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-zinc-400 ${textTone}`}
        >
          {items.map((item, idx) => (
            <li key={idx} className="pl-1">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Unordered list (allow blank lines between bullet items)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (/^[-*]\s+/.test(cur)) {
          items.push(cur.replace(/^[-*]\s+/, ""));
          i++;
          continue;
        }
        if (cur === "") {
          let nextNonEmpty = i + 1;
          while (nextNonEmpty < lines.length && lines[nextNonEmpty].trim() === "") {
            nextNonEmpty++;
          }
          if (
            nextNonEmpty < lines.length &&
            /^[-*]\s+/.test(lines[nextNonEmpty].trim())
          ) {
            i = nextNonEmpty;
            continue;
          }
        }
        break;
      }
      blocks.push(
        <ul
          key={key++}
          className={`list-disc space-y-1.5 pl-5 marker:text-zinc-400 ${textTone}`}
        >
          {items.map((item, idx) => (
            <li key={idx} className="pl-1">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={key++} className={textTone}>
        {renderInline(paraLines.join(" "))}
      </p>
    );
  }

  return (
    <div
      className={`min-w-0 break-words ${isReasoning ? "space-y-2" : "space-y-2.5"}`}
    >
      {blocks}
    </div>
  );
}
