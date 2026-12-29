/**
 * Splitting of long markdown into chunks that can be translated one LLM call
 * at a time. A single call is capped at 4096 output tokens by every provider's
 * `translate()`, so long documents were silently cut short.
 *
 * Chunks end at paragraph (blank-line) boundaries and never split a fenced code
 * block. Oversized blocks fall back to line, then sentence, then hard splits.
 */

export const TRANSLATE_CHUNK_CHARS = 6000;

/** Splits text into blocks separated by blank lines; a fenced code block is one block. */
function toBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;

  const flush = () => {
    if (current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
  };

  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && line.trim() === "") {
      flush();
    } else {
      current.push(line);
    }
  }
  flush();
  return blocks;
}

/** Packs pieces into groups of at most maxChars, joined with `sep`. */
function pack(pieces: string[], sep: string, maxChars: number): string[] {
  const out: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current && current.length + sep.length + piece.length > maxChars) {
      out.push(current);
      current = piece;
    } else {
      current = current ? current + sep + piece : piece;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Splits one over-long line at sentence ends, then at spaces, then hard. */
function splitLongLine(line: string, maxChars: number): string[] {
  const sentences = line.split(/(?<=[.!?])\s+/);
  const pieces: string[] = [];
  for (const s of sentences) {
    if (s.length <= maxChars) {
      pieces.push(s);
      continue;
    }
    for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars));
  }
  return pack(pieces, " ", maxChars);
}

function splitBlock(block: string, maxChars: number): string[] {
  if (block.length <= maxChars) return [block];
  const lines = block.split("\n").flatMap((l) => (l.length > maxChars ? splitLongLine(l, maxChars) : [l]));
  return pack(lines, "\n", maxChars);
}

/** Joins each single-line heading with the block after it, so a heading never ends a chunk. */
function keepHeadingsWithBody(blocks: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const isHeading = /^#{1,6}\s/.test(blocks[i]) && !blocks[i].includes("\n");
    if (isHeading && i + 1 < blocks.length) {
      out.push(blocks[i] + "\n\n" + blocks[i + 1]);
      i++;
    } else {
      out.push(blocks[i]);
    }
  }
  return out;
}

/** Returns the text split into chunks of at most `maxChars`; joining them with a blank line restores the document. */
export function splitForTranslation(text: string, maxChars: number = TRANSLATE_CHUNK_CHARS): string[] {
  const blocks = keepHeadingsWithBody(toBlocks(text)).flatMap((b) => splitBlock(b, maxChars));
  return pack(blocks, "\n\n", maxChars);
}
