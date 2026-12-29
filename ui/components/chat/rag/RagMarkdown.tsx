"use client";

/**
 * RagMarkdown — tiny, XSS-safe renderer for model answers.
 *
 * Everything is emitted as React elements (no dangerouslySetInnerHTML), so any
 * HTML in the model output is rendered as literal text.
 *
 * Supported: paragraphs, "-"/"*" bullet lists, "1." numbered lists, "#" headings
 * (rendered as bold lines), **bold**, *italic*, `code`, and citation markers
 * like [1] or [1, 2] which become small badges linking to the matching source.
 */

import type { ReactNode } from "react";
import type { RagSource } from "@/lib/rag/types";
import { SourceLink } from "./SourcesPanel";

interface Props {
  text: string;
  sources?: RagSource[];
  /** When set, citation badges call this instead of opening the document in a new tab. */
  onSourceClick?: (source: RagSource) => void;
}

// Order matters: bold before italic. Citation group: [1] or [1, 2].
const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|\[\d+(?:\s*,\s*\d+)*\])/g;

function CitationBadge({
  n,
  sources,
  onSourceClick,
}: {
  n: number;
  sources?: RagSource[];
  onSourceClick?: (source: RagSource) => void;
}) {
  const src = sources?.[n - 1];
  const cls =
    "mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-1 align-text-top text-[10px] font-medium leading-none";
  if (!src) {
    return <span className={`${cls} text-muted-foreground`}>{n}</span>;
  }
  return (
    <SourceLink
      source={src}
      onSourceClick={onSourceClick}
      title={src.title}
      className={`${cls} bg-background text-primary hover:bg-primary hover:text-primary-foreground`}
    >
      {n}
    </SourceLink>
  );
}

function renderInline(
  text: string,
  sources: RagSource[] | undefined,
  keyPrefix: string,
  onSourceClick?: (source: RagSource) => void
): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(INLINE_RE).forEach((part, i) => {
    if (!part) return;
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      out.push(
        <strong key={key}>{renderInline(part.slice(2, -2), sources, key, onSourceClick)}</strong>
      );
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      out.push(
        <code key={key} className="rounded bg-background px-1 py-0.5 text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      );
    } else if (/^\*[^*\s][^*]*\*$/.test(part)) {
      out.push(<em key={key}>{part.slice(1, -1)}</em>);
    } else if (/^\[\d+(?:\s*,\s*\d+)*\]$/.test(part)) {
      part
        .slice(1, -1)
        .split(",")
        .forEach((num, j) =>
          out.push(
            <CitationBadge
              key={`${key}-${j}`}
              n={parseInt(num.trim(), 10)}
              sources={sources}
              onSourceClick={onSourceClick}
            />
          )
        );
    } else {
      out.push(part);
    }
  });
  return out;
}

type Block =
  | { type: "p"; lines: string[] }
  | { type: "ul" | "ol"; items: string[] }
  | { type: "h"; text: string };

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let current: Block | null = null;
  const flush = () => {
    if (current) blocks.push(current);
    current = null;
  };

  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "h", text: heading[1] });
    } else if (bullet || numbered) {
      const type = bullet ? "ul" : "ol";
      const item = (bullet ?? numbered)![1];
      const cur = current as Block | null;
      if (cur && cur.type === type) cur.items.push(item);
      else {
        flush();
        current = { type, items: [item] };
      }
    } else {
      const cur = current as Block | null;
      if (cur && cur.type === "p") cur.lines.push(line);
      else {
        flush();
        current = { type: "p", lines: [line] };
      }
    }
  }
  flush();
  return blocks;
}

export function RagMarkdown({ text, sources, onSourceClick }: Props) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-2 break-words">
      {blocks.map((b, i) => {
        const key = `b${i}`;
        if (b.type === "h") {
          return (
            <p key={key} className="font-semibold" data-md-heading="">
              {renderInline(b.text, sources, key, onSourceClick)}
            </p>
          );
        }
        if (b.type === "p") {
          return (
            <p key={key}>
              {b.lines.map((l, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  {renderInline(l, sources, `${key}-${j}`, onSourceClick)}
                </span>
              ))}
            </p>
          );
        }
        const List = b.type === "ul" ? "ul" : "ol";
        return (
          <List
            key={key}
            className={`ml-5 space-y-0.5 ${b.type === "ul" ? "list-disc" : "list-decimal"}`}
          >
            {b.items.map((it, j) => (
              <li key={j}>{renderInline(it, sources, `${key}-${j}`, onSourceClick)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
