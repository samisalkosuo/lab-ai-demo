# Content Tab — Show Original File Content

## Overview

The Content tab in the document detail view currently shows text reassembled from the
`DOCUMENT_CHUNKS` table. This is processed/extracted text — Markdown syntax has been
stripped by the Docling ingestion pipeline.

The goal is to change the Content tab so it fetches and displays the **original uploaded
file** instead. Rules:

- If `mime_type` starts with `text/` → fetch the file and display it as raw text in a `<pre>`.
- If `mime_type` is specifically `text/markdown` (or `text/x-markdown`) → show raw text by
  default, but add a toggle button above the content area to switch to **rendered Markdown**
  (using the existing `RagMarkdown` component).
- If `mime_type` does not start with `text/` → show a message:
  `"<mime_type> cannot be viewed, please download"`.
- If `mime_type` is unknown/absent → fall back to displaying raw text (same as today but
  from the file, not chunks).
- The existing chunk-based fetch (`/api/documents/{id}/chunks`) is no longer needed for the
  Content tab; the chunks fetch can be removed from `DocumentDetail` unless the Chunks tab
  still needs it (it does — keep it).

The file is already proxied through `/api/documents/{id}/file` (the Download button uses
this endpoint). The same route is reused for fetching content.

---

## Sub-Tasks

---

### Sub-Task 1 — Add i18n keys for new UI strings

**Intent**  
All new user-visible strings must live in the message files. Add the keys before touching
any component code.

**Expected Outcomes**  
- `npm run i18n:check` in `ui/` passes with no missing keys across all 5 language files.

**Todo List**  
1. Add the following keys under `documents.*` in all 5 message files (`en`, `fi`, `sv`, `da`, `no`):
   - `viewRaw` — button label to switch to raw text view (e.g. "Raw")
   - `viewRendered` — button label to switch to rendered view (e.g. "Rendered")
   - `cannotViewMimeType` — message when file is not viewable:
     `"{mimeType} cannot be viewed, please download."` (ICU placeholder `{mimeType}`)
   - `failedToLoadFile` — error when the file fetch fails:
     `"Failed to load file: {error}"` (ICU placeholder `{error}`)
2. Run `npm run i18n:check` from `ui/` and confirm it exits 0.

**Relevant Context**  
- Message files: `ui/messages/en.json`, `fi.json`, `sv.json`, `da.json`, `no.json`
- Existing nearby keys: `noContent`, `failedToLoadContent` under `documents.*`

**Status**: [ ] pending

---

### Sub-Task 2 — Refactor the Content tab in `DocumentDetail`

**Intent**  
Replace the chunk-based content display with a file fetch. Apply the mime-type viewing
rules. Add the raw/rendered toggle for Markdown files.

**Expected Outcomes**  
- Content tab fetches `/api/documents/{id}/file` (text response).
- `text/*` files: content shown in `<pre>` by default.
- `text/markdown` (or `text/x-markdown`): toggle button visible above content; default view
  is Raw; clicking toggles to Rendered (uses `RagMarkdown`); clicking again goes back.
- Non-text mime types: shows the `cannotViewMimeType` message with the actual mime type.
- Unknown mime type (absent): falls back to raw text display.
- Loading state: skeleton shown while fetching.
- Error state: `failedToLoadFile` message shown.
- The Chunks tab is unaffected — its `chunks` state and fetch remain.

**Todo List**  
1. In `DocumentDetail.tsx`:
   a. Remove the `contentText` derived variable (assembled from chunks).
   b. Add new state: `fileText`, `loadingFile`, `fileError`, `viewMode` (`"raw" | "rendered"`).
   c. Add a `useEffect` that fetches `/api/documents/{id}/file` as text when the component
      mounts. Store the text in `fileText`. Use `fullDoc.mime_type` (available from the
      already-loaded enriched document) to decide rendering.
   d. Replace the Content tab JSX:
      - Loading: skeleton (same as before).
      - Error: `failedToLoadFile` message.
      - Non-text mime type: `cannotViewMimeType` message.
      - Text content: `<ScrollArea>` containing either `<pre>` (raw) or `<RagMarkdown>` (rendered).
      - For Markdown mime types only: add a small toggle button group above the ScrollArea
        (`viewRaw` / `viewRendered` labels) that flips `viewMode` state.
2. Import `RagMarkdown` from `@/components/chat/rag/RagMarkdown`.
3. Use `useTranslations("documents")` keys added in Sub-Task 1.

**Relevant Context**  
- Component: `ui/components/documents/DocumentDetail.tsx`
- File proxy route: `ui/app/api/documents/[id]/file/route.ts` — already streams the file
  through from the Ingestion API; fetching it as text works for `text/*` files.
- `RagMarkdown`: `ui/components/chat/rag/RagMarkdown.tsx` — takes `text: string`, no
  `sources` needed here.
- `fullDoc.mime_type` is populated after the enriched metadata fetch (the existing
  `useEffect` for `/api/documents/{id}`). The file fetch should also wait or simply run in
  parallel — `mime_type` is only needed to choose the rendering mode, not to fetch.
- Markdown mime type check: `mime_type === "text/markdown" || mime_type === "text/x-markdown"`.
- Text mime type check: `mime_type?.startsWith("text/")` (or absent → treat as text).

**Status**: [ ] pending

---

### Sub-Task 3 — Validation

**Intent**  
Confirm the build and lint pass cleanly with no new warnings.

**Expected Outcomes**  
- `npm run i18n:check` passes.
- `npm run build` passes with no type errors.
- `npm run lint` shows no new problems.

**Todo List**  
1. Run `npm run i18n:check` from `ui/`.
2. Run `npm run build` from `ui/`.
3. Run `npm run lint` from `ui/`.
4. Fix any issues found.

**Status**: [ ] pending
