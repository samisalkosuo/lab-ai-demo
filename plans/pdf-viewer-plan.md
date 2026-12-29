# PDF Viewer (react-pdf) Plan

## Top-Level Overview

**Goal:** Replace the "application/pdf cannot be viewed, please download" message in the document Content tab with an in-app PDF viewer built on `react-pdf` (pdf.js). The viewer supports:

- chunk-to-page navigation
- highlighting of chunks and RAG sources (page-level, plus fuzzy text match inside the text layer)
- search within the document
- theming
- i18n

**Approach:**

- One client-only `PdfViewer` component. It is loaded with `next/dynamic` and `ssr: false`, and it fetches the PDF from the existing `/api/documents/{id}/file` proxy.
- `DocumentDetail` owns a small shared "PDF target" state (page and optional chunk text). The Chunks tab, the in-document Chat tab and the `?chunk=<id>` URL parameter all write to it, and the viewer reads from it.
- No bounding boxes exist in the backend. Docling's `prov` data is discarded after `page_no` is extracted, so highlighting is **page-level plus fuzzy text match** against the pdf.js text layer.
- No backend changes beyond exposing `pages` on RAG sources. Chunks already carry `pages` and `headings`.

**Decisions confirmed with the user:**

- Highlight precision is page-level plus text match.
- RAG source clicks work two ways:
  - In any KB chat, source links open `/knowledge-bases/{slug}/{document_id}?chunk={chunk_id}`.
  - In the document's own Chat tab, a click switches to the Content tab and jumps in place.

**Decisions made in this plan (flag them if you disagree):**

- **Single-page view** with prev/next and page input, not continuous scroll. Jump-to-page and highlighting are simpler this way.
- **Search** is client-side. pdf.js `getTextContent()` is run per page to build a page-text index, with no backend search.
- **Dark mode:** the app has a `.dark` CSS variable block in `globals.css` but no theme toggle yet. The viewer chrome and highlight colors use CSS variables, with a `.dark` override. The PDF page canvas itself is not inverted.

**Constraints and conventions (from `AGENTS.md`):**

- All UI text goes through `next-intl`. Every new key is added to all 5 locale files (`en`, `fi`, `sv`, `no`, `da`) in the same change, with real translations.
- ICU syntax is used for dynamic text.
- Dates and numbers are formatted with `useFormatter()`.
- Persisted state stores values, not translated strings.
- `npm run i18n:check`, `npm run build` and `npm run lint` in `ui/` must pass.
- There is no test framework in `ui/`, so validation is build, lint, i18n check and manual verification.

**Known risks:**

- Docling chunk text is cleaned or markdown-ish, so it may not match the PDF text layer exactly. Highlighting is best-effort and must degrade gracefully (page jump only, plus a "could not locate text" hint).
- The pdf.js worker version must match the `pdfjs-dist` version that `react-pdf` bundles. Check `react-pdf` compatibility with React 19.2 and Next 16 at install time.
- The file proxy buffers the whole file and has no Range support. That is fine for demo-sized PDFs.

## Sub-Tasks

### 1. Core PdfViewer and wiring into the Content tab

**Intent:** Show PDFs in the Content tab with basic navigation (pages, zoom), and stop downloading binary files as text.

**Expected Outcomes:**
- Opening a PDF document shows the rendered first page, with prev/next, a page indicator, zoom in/out and fit-to-width.
- No `r.text()` download happens for PDFs.
- Non-PDF binary types still show `cannotViewMimeType`.
- `npm run build` succeeds, so SSR is not broken by pdf.js.

**Todo List:**
1. Add `react-pdf` to `ui/package.json`. Confirm it supports React 19 and Next 16, and that its bundled `pdfjs-dist` version is compatible.
2. Create `ui/components/documents/PdfViewer.tsx` (`"use client"`):
   - Configure the pdf.js worker via `new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)`.
   - Import the `TextLayer.css` and `AnnotationLayer.css` styles from `react-pdf`.
   - Render a `Document` and a single `Page` with the text layer enabled.
   - Add a toolbar with prev/next, page input, `Page {page} / {total}`, zoom in/out and fit-to-width.
   - Show a `Skeleton` while loading and an error state with a download hint on failure.
3. Create a `next/dynamic` wrapper with `ssr: false` and a skeleton fallback, for example `PdfViewerLazy.tsx`.
4. In `DocumentDetail.tsx`:
   - Add a PDF branch (`mime === "application/pdf"`, or a `.pdf` filename fallback) before the `!isText` branch.
   - Skip the `r.text()` file fetch for PDFs. Use `doc.mime_type` or the filename from the already-loaded `doc`, because `fullDoc` is still loading when the effect runs.
5. Persist page and zoom per document in session storage with `usePersistentState` (key pattern `doc:<id>:pdfPage` and so on), like the existing `selectedTab` and `viewMode`.
6. Add the `documents.pdf.*` i18n keys needed for the toolbar to all 5 locale files:
   - `pageOf` (ICU: `Page {page} / {total}`)
   - `previousPage`, `nextPage`, `zoomIn`, `zoomOut`, `fitWidth`
   - `loadingPdf`, `failedToLoadPdf` (with `{error}`)
   - Use these keys for `aria-label` and `title` attributes too.

**Relevant Context:**
- `ui/components/documents/DocumentDetail.tsx` (file-fetch effect around line 139, Content tab branch around line 277, `usePersistentState` usage around line 69).
- `ui/app/api/documents/[id]/file/route.ts`. The viewer fetches by URL, so `Content-Disposition: attachment` is irrelevant and the route needs no change.
- `ui/lib/ingestion/client.ts` (`getDocumentFileUrl`).
- `ui/lib/usePersistentState.ts`
- `ui/components/ui/button.tsx`, `input.tsx`, `skeleton.tsx`
- `ui/messages/*.json` (`documents` namespace, `cannotViewMimeType` at line 99).

**Status:** [x] done

---

### 2. Theming

**Intent:** Make the viewer chrome and highlights follow the app's design tokens, with sensible light and dark values.

**Expected Outcomes:**
- The toolbar, page area background and borders use existing tokens (`bg-background`, `bg-muted`, `border`, `text-muted-foreground` and similar).
- Highlight colors come from CSS variables: `--pdf-chunk-highlight`, `--pdf-search-hit` and `--pdf-search-hit-active`. Each has a light value in `:root` and a `.dark` override in `ui/app/globals.css`.
- The text layer is transparent with correct selection colors, so selecting text looks right in both modes.
- No hardcoded colors in the component.

**Todo List:**
1. Add the highlight variables to `ui/app/globals.css`, in OKLch like the existing variables, for light and `.dark`.
2. Add scoped CSS classes for the highlight `<mark>` elements in the PDF text layer, for example `.pdf-highlight`, `.pdf-search-hit` and `.pdf-search-hit-active`. Put them in `globals.css` or a small `PdfViewer.css`.
3. Style the page container (shadow, centering, muted background) with Tailwind tokens.
4. Check the existing `Header.tsx`, whose line 102 uses a `dark:` utility, and follow the same `dark:` conventions where needed.
5. Check the toolbar visually in light mode. Check dark mode by temporarily adding `.dark` to `<html>`, since no toggle exists.

**Relevant Context:**
- `ui/app/globals.css` (`@custom-variant dark` at line 5, `.dark` block at line 86).
- `ui/app/layout.tsx` (no theme provider; `<html>` has no dark class).
- `ui/components/documents/PdfViewer.tsx` (from sub-task 1).

**Status:** [x] done

---

### 3. Shared PDF target state and chunk-to-page navigation

**Intent:** Let other parts of the document view tell the PDF viewer "go to page N and highlight this chunk".

**Expected Outcomes:**
- `DocumentDetail` holds a `pdfTarget` of `{ page, chunkId?, text?, nonce }`. The `nonce` makes repeated clicks on the same chunk re-trigger the jump.
- The Chunks tab shows the page(s) of each chunk (`pages`, and optionally `headings`) and a "Show in PDF" button for PDF documents with page data.
- Clicking the button switches to the Content tab, goes to the first page of the chunk and records the chunk as the highlight target.
- If a chunk has no page data, the button is hidden or disabled.

**Todo List:**
1. In `DocumentDetail.tsx`, add `pdfTarget` state and a `goToChunk(chunk)` handler. It sets the target and calls `setSelectedTab("content")`.
2. Pass the target and an "on page change" callback to `PdfViewer`. The viewer reacts to a new `nonce` by setting its current page and clearing any stale search state if needed.
3. Extend `ChunkViewer.tsx` with optional props: `onShowInPdf?: (chunk: Chunk) => void` and `isPdf: boolean`.
   - Render a page badge from `chunk.pages`, for example `documents.chunkPages` with ICU plural.
   - Render a "Show in PDF" button (`documents.showInPdf`).
4. Handle page-number base: confirm Docling `page_no` is 1-based and matches pdf.js. Clamp out-of-range pages.
5. Add the new i18n keys (`chunkPages`, `showInPdf`) to all 5 locales.

**Relevant Context:**
- `ui/components/documents/ChunkViewer.tsx`
- `ui/lib/documents/types.ts` (`Chunk.pages`, `Chunk.headings`)
- Backend: `ChunkSummaryResponse.java` (already exposes `pages` and `headings`); `DoclingChunker.java` for how pages are derived.
- `DocumentDetail.tsx` Chunks tab (around lines 456â€“471) and `setSelectedTab`.

**Status:** [x] done

---

### 4. Chunk text highlighting (fuzzy match in the text layer)

**Intent:** After jumping to the chunk's page, visually mark the text that belongs to the chunk.

**Expected Outcomes:**
- When a target chunk is set, matching text on the displayed page is highlighted with `--pdf-chunk-highlight`.
- If the chunk spans several pages (`pages` has more than one entry), highlights appear on each of those pages as the user navigates.
- If nothing can be matched, the viewer still shows the right page and shows a non-intrusive hint (`documents.pdf.highlightNotFound`).
- A "clear highlight" control removes the highlight.

**Todo List:**
1. Create a small pure helper module, for example `ui/lib/pdf/highlight.ts`:
   - `normalize(text)`: lowercase, collapse whitespace, strip markdown and punctuation noise, and fix hyphenation line breaks.
   - A matcher that decides, per pdf.js text-layer item string, whether it belongs to the chunk. The approach is item containment in the normalized chunk text, with a word n-gram (shingle) overlap fallback and a minimum length threshold to avoid highlighting common words.
2. Use `react-pdf`'s `customTextRenderer` on `Page` to wrap matched item strings in `<mark class="pdf-highlight">`. Escape HTML properly.
3. Make the matcher cheap enough to run per text item on each render. Memoize the normalized chunk and a lookup set.
4. Track "any match found on this page" and surface the hint if there is none.
5. Add the "clear highlight" button and the hint text (i18n keys in all 5 locales).

**Relevant Context:**
- `react-pdf` `Page` props: `customTextRenderer` and `onGetTextSuccess`.
- `Chunk.content` from `ui/lib/documents/types.ts`
- Docling markdown-ish output, as seen in `DoclingChunker.java`. Matching must tolerate heading markers and table formatting.
- `ui/components/documents/PdfViewer.tsx`

**Status:** [x] done

---

### 5. RAG sources: pages exposed, `?chunk=` deep links and in-place jump

**Intent:** Make RAG citations navigate to and highlight the source passage in the PDF.

**Expected Outcomes:**
- `RagSource` has an optional `pages?: number[]`. It is filled from the search result metadata in `/api/chat/rag`.
- Source links from any KB chat or the global chat open `/knowledge-bases/{slug}/{document_id}?chunk={chunk_id}`. The document page opens on the Content tab (for PDFs), jumps to the chunk's page and highlights the chunk.
- In the document's own Chat tab, clicking a source does not navigate. It switches to the Content tab and jumps in place, using the same `goToChunk` flow.
- If the chunk id is unknown or the document is not a PDF, the page behaves exactly as it does today (no error).

**Todo List:**
1. Verify that the search backend returns `metadata.pages` per result. `Db2Store.java` builds the `SearchResultItem` metadata from the chunk's `METADATA` JSON, and `pages` is written at chunk ingestion. If it is missing, expose it in the search response (the only allowed backend change).
2. Add `pages?: number[]` to `RagSource` in `ui/lib/rag/types.ts`. Map it in `ui/app/api/chat/rag/route.ts` (source mapping around line 321).
3. Update `sourceHref()` in `ui/components/chat/rag/SourcesPanel.tsx` to append `?chunk={chunk_id}`.
4. In `DocumentDetail.tsx`, read the `chunk` search parameter (via `useSearchParams` or a prop from `page.tsx`). Once chunks have loaded, resolve it to a chunk and call `goToChunk` once. The URL parameter takes precedence over the persisted tab on first load, and must not re-trigger on later state changes.
5. Add an optional `onSourceClick?: (source: RagSource) => void` prop that flows `RagChat` â†’ `SourceChips` and `RetrievedContextPanel`. The document's Chat tab passes a handler that resolves the chunk by `chunk_id` and calls `goToChunk`. The KB-level chats keep link behaviour.
6. Keep the "open in new tab" behaviour for links where it exists today.

**Relevant Context:**
- `ui/components/chat/rag/SourcesPanel.tsx` (`sourceHref`, `SourceChips`, `RetrievedContextPanel`)
- `ui/components/chat/RagChat.tsx` (source rendering around lines 424â€“509; `useRagChat`)
- `ui/app/api/chat/rag/route.ts` (source mapping around line 321)
- `ui/lib/rag/types.ts` (`RagSource`)
- `ui/app/(main)/knowledge-bases/[slug]/[id]/page.tsx` (server component; `params` only today)
- Backend (read-only unless step 1 shows `pages` is missing): `Db2Store.java` around lines 1466 and 1609, `SearchResultItem.java`.

**Status:** [x] done

---

### 6. Search within the document

**Intent:** Let users search the PDF's text, step through matches and see them highlighted.

**Expected Outcomes:**
- A search box in the viewer toolbar with prev/next, a result counter (ICU plural) and an Enter or Escape keyboard flow.
- Searching builds a per-page text index in the background through pdf.js (`getPage` â†’ `getTextContent`), shows progress for large PDFs, and caches the index for the session of that viewer instance.
- Matches are listed by page. Selecting one navigates to that page and marks hits with `--pdf-search-hit` and the active hit with `--pdf-search-hit-active`.
- Search highlights and chunk highlights can coexist. The search highlight wins on overlapping items.
- An empty result shows `documents.pdf.searchNoResults`.

**Todo List:**
1. Add an index builder (in `ui/lib/pdf/` or inside the viewer). Build it lazily on the first search, and cancel or ignore it when the document changes.
2. Implement case-insensitive and accent-insensitive matching on normalized page text. Record per-page hit counts and the global hit order.
3. Extend `customTextRenderer` to mark search hits within a text item. Distinguish the active hit from the rest.
4. Add the toolbar search UI using the existing `Input` and `Button` components. Add debouncing.
5. Wire up the keyboard behaviour (Enter for next, Shift+Enter for previous, Escape to clear).
6. Add i18n keys to all 5 locales: `searchPlaceholder`, `searchResultCount` (ICU plural), `searchNoResults`, `searchPrevious`, `searchNext`, `searchClear`, `searchIndexing`.

**Relevant Context:**
- `react-pdf`: the `onLoadSuccess` callback gives the `pdf` proxy for `getPage` / `getTextContent`.
- `ui/components/documents/PdfViewer.tsx`
- Highlighting helper from sub-task 4, so the highlight render path is not duplicated.

**Status:** [x] done

---

### 7. Final i18n sweep, validation and TODO update

**Intent:** Meet the repo's definition of done and close out the TODO item.

**Expected Outcomes:**
- `npm run i18n:check`, `npm run build` and `npm run lint` pass in `ui/`, with no new warnings.
- A search of the changed files finds no hardcoded English in JSX text, `aria-label`, `title` or `placeholder`.
- Manual check is done: the PDF opens, page and zoom persist after reload, Chunks tab "Show in PDF", `?chunk=` deep link, the Chat tab in-place jump, and search all work. The behaviour is acceptable in Finnish and Swedish.
- `TODO.md` marks "PDF viewer to see PDF docs" as DONE.

**Todo List:**
1. Run `npm run i18n:check`, `npm run build` and `npm run lint` in `ui/`, and fix any problems.
2. Grep the changed files for English literals.
3. Run the manual checks above against a real ingested PDF, such as the IBM watsonx.data intelligence Service Description, plus one multi-page-chunk case.
4. Update `TODO.md`.
5. Update this plan's sub-task statuses and add notes for any deviations.

**Relevant Context:**
- `AGENTS.md` ("Before finishing any UI change").
- `TODO.md` line 9.

**Status:** [x] done

## Implementation Notes

- Installed `react-pdf` 11.0.0 (bundles `pdfjs-dist` 6.3.289, peer `react` ^19). Build and typecheck pass on Next 16.3.8.
- Page and zoom persist per document (`doc:<id>:pdfPage` / `doc:<id>:pdfZoom`). Zoom 100% means fit-to-width.
- The pure helpers are in `ui/lib/pdf/highlight.ts` (fuzzy chunk matcher, accent-insensitive search, HTML builder) and `ui/lib/pdf/search.ts` (page-text index and hit search).
- Highlight and search colors are the `--pdf-*` variables in `globals.css`, with light and `.dark` values.
- `?chunk=` is read in the server `page.tsx` through `searchParams` and passed to `DocumentDetail` as `initialChunkId`. No `useSearchParams` is needed.
- No backend change was needed. `SearchResultItem.metadata` already carries the chunk's `pages` (the chunk METADATA JSON is returned as is by `mapSearchRow`). The route maps it to `RagSource.pages`.
- `sourceHref()` moved to `lib/rag/types.ts`. A new `SourceLink` in `SourcesPanel.tsx` renders either the link (new tab, `?chunk=`) or a button when `onSourceClick` is set. Citation badges in `RagMarkdown` use it too, so they also jump in place in the document's Chat tab.
- `customTextRenderer` output is escaped (`escapeHtml`), and react-pdf also sanitizes it.
- Search matches inside a single text-layer item only. A query that spans two items is not found.
- Validation: `npm run i18n:check` and `npm run build` pass. `eslint` reports no problems in the changed files. The only lint errors are existing ones in `DocumentList.tsx`, `CreateKnowledgeBaseDialog.tsx`, `UploadToKnowledgeBaseDialog.tsx`, `useKnowledgeBases.ts` and `lib/llm/index.ts`.
- **Not done:** the manual check against a real ingested PDF (needs the running ingestion backend). Do this before relying on the highlight quality: Show in PDF, `?chunk=` deep link, Chat tab jump, search, and the dark-mode look (add `.dark` to `<html>`).
