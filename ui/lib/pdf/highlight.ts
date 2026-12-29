/**
 * Pure helpers for highlighting text inside the pdf.js text layer.
 *
 *  - `fold` / `findAll`: case- and accent-insensitive search that keeps string
 *    positions (output has the same length as the input), used for in-document search.
 *  - `createChunkMatcher`: best-effort fuzzy matcher that decides whether a text-layer
 *    item belongs to a chunk. Chunk text is cleaned/markdown-ish and rarely equals
 *    the PDF text exactly, so matching is by containment and word-trigram overlap.
 *  - `renderItemHtml`: builds the (escaped) HTML for `customTextRenderer`.
 */

/** Lower-cases and strips accents while preserving string length (1 char in → 1 char out). */
export function fold(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const base = ch.normalize("NFD")[0] ?? ch;
    out += base.toLowerCase()[0] ?? base;
  }
  return out;
}

/** Start positions of all non-overlapping occurrences of `foldedQuery` in `text`. */
export function findAll(text: string, foldedQuery: string): number[] {
  if (!foldedQuery) return [];
  const folded = fold(text);
  const out: number[] = [];
  let from = 0;
  for (;;) {
    const at = folded.indexOf(foldedQuery, from);
    if (at === -1) break;
    out.push(at);
    from = at + foldedQuery.length;
  }
  return out;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Normalises text for fuzzy comparison: lower-case, no accents, fixes hyphenation
 * line breaks, and reduces everything that is not a letter or digit (markdown
 * markers, table pipes, punctuation) to single spaces.
 */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/-[ \t]*\r?\n[ \t]*/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function trigrams(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + 2 < words.length; i++) {
    out.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return out;
}

const MIN_CONTAINED_LENGTH = 12;
const MIN_PADDED_LENGTH = 6;
const MIN_TRIGRAM_OVERLAP = 0.6;

/** Returns a predicate: does this text-layer item string belong to the chunk? */
export function createChunkMatcher(chunkText: string): (itemText: string) => boolean {
  const chunk = normalize(chunkText);
  const padded = ` ${chunk} `;
  const shingles = new Set(trigrams(chunk.split(" ")));
  const cache = new Map<string, boolean>();

  return (itemText: string) => {
    const cached = cache.get(itemText);
    if (cached !== undefined) return cached;

    const norm = normalize(itemText);
    let result = false;
    if (norm) {
      if (norm.length >= MIN_CONTAINED_LENGTH && chunk.includes(norm)) {
        result = true;
      } else {
        const words = norm.split(" ");
        if (words.length >= 3) {
          const grams = trigrams(words);
          const hits = grams.filter((g) => shingles.has(g)).length;
          result = hits / grams.length >= MIN_TRIGRAM_OVERLAP;
        } else if (norm.length >= MIN_PADDED_LENGTH) {
          result = padded.includes(` ${norm} `);
        }
      }
    }
    cache.set(itemText, result);
    return result;
  };
}

export interface ItemHit {
  start: number;
  active: boolean;
}

/**
 * HTML for one text-layer item. Search hits are nested inside the chunk mark so
 * the search highlight is drawn on top of the chunk highlight.
 */
export function renderItemHtml(
  str: string,
  options: { chunk: boolean; hits: ItemHit[]; hitLength: number }
): string {
  const { chunk, hits, hitLength } = options;
  let html = "";
  let pos = 0;
  for (const hit of hits) {
    html += escapeHtml(str.slice(pos, hit.start));
    const cls = hit.active ? "pdf-search-hit pdf-search-hit-active" : "pdf-search-hit";
    html += `<mark class="${cls}">${escapeHtml(str.slice(hit.start, hit.start + hitLength))}</mark>`;
    pos = hit.start + hitLength;
  }
  html += escapeHtml(str.slice(pos));
  return chunk ? `<mark class="pdf-highlight">${html}</mark>` : html;
}
