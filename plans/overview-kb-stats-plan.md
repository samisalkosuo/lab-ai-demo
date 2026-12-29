# Overview page: knowledge-base-oriented statistics

## Overview

The Overview page ([`ui/app/(main)/stats/page.tsx`](../ui/app/(main)/stats/page.tsx)) still uses the old "document type / category" model. It shows five hardcoded types, only translates the five seeded categories, and counts documents from knowledge bases (KBs) the user cannot see in the sidebar. This plan makes the page KB-centric and limits it to the KBs the user can see.

Decisions (confirmed with user):
- **Stat cards (3):** Total Documents, Knowledge Bases, Total Storage.
- **Charts (4):** Documents by KB (bar), KB Distribution (pie), Storage by KB (bar), File Types (pie).
- **Removed from Overview:** Total Chunks, Last Ingested, Documents Ingested Over Time, the old "Document Types" card.
- **Scope:** only KBs returned by `/api/knowledge-bases` (seeded, shared and the user's own KBs). Documents are matched to a KB by `doc.category === kb.stored_category`. Documents whose category matches no visible KB are excluded.
- **Naming:** use `kb.name`, as the sidebar does. This makes custom KBs readable and avoids the raw `suojaudu_tieto...` category strings.
- **No backend change.** All data already exists in `/api/documents` (`category`, `file_size`, `mime_type`) and `/api/knowledge-bases` (`name`, `stored_category`, `document_count`).

Out of scope: the per-KB statistics page (`ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx`) is unchanged. It still uses `totalChunks`, `lastIngestedDate`, `countByDate`, `countByField` and the keys `stats.totalChunks`, `stats.lastIngested`, `stats.docsOverTime`, so those helpers and keys must stay.

## Sub-tasks

### 1. Add KB-aware stats helpers
**Intent:** Compute the new aggregates in one place, in the existing stats utility module.

**Expected outcomes:**
- Functions that take the documents plus the visible KB list and return chart-ready data.
- Documents outside the visible KBs are ignored.

**Todo:**
1. In [`ui/lib/documents/stats.ts`](../ui/lib/documents/stats.ts) add `countByKnowledgeBase(docs, kbs)`. It returns `{name, value}[]` (document count per KB, name = `kb.name`). Keep KBs with 0 documents out of the charts, but still count them in the card.
2. Add `storageByKnowledgeBase(docs, kbs)`. It returns `{name, value}[]` with the sum of `file_size` per KB, using a consistent unit chosen in task 2.
3. Add `countByFileType(docs, kbs)`. It groups by `mime_type`, maps it to a short label (e.g. PDF, DOCX, TXT, other) with an "Unknown" bucket for missing values, and caps the slices as `countByField` does.
4. Add `totalFileSize(docs)`.
5. Keep all existing exports. `countByCategory` becomes unused on the Overview page; remove it only if nothing else uses it (grep showed only the Overview page uses it).

**Relevant context:**
- [`ui/lib/documents/stats.ts`](../ui/lib/documents/stats.ts): existing helpers and the 15-slice cap convention.
- [`ui/lib/documents/types.ts`](../ui/lib/documents/types.ts): `DocumentBase` has `category`, `mime_type?`, `file_size?`.
- [`ui/lib/ingestion/client.ts`](../ui/lib/ingestion/client.ts): `KnowledgeBase` has `stored_category`, `name`, `document_count`.

**Status:** [x] done

**Implementation notes for sub-task 2 (and 3):** all in [`ui/lib/documents/stats.ts`](../ui/lib/documents/stats.ts); `tsc --noEmit` and eslint on the file pass. All existing exports are kept, including `countByCategory` (still unused by the new Overview; not removed).
- `countByKnowledgeBase(docs: Document[], kbs: KnowledgeBase[]): {name: string; value: number}[]`. Name = `kb.name`, in `kbs` order, KBs with 0 docs omitted. Use `kbs.length` for the card, not this result.
- `storageByKnowledgeBase(docs, kbs): {name; value}[]`. **Unit decision: value is in MB (1 MB = 1024*1024 bytes), rounded to 2 decimals.** KBs with 0 storage omitted. Missing `file_size` counts as 0. Set the chart's `valueLabel` to an MB label (translate the unit key in sub-task 3, e.g. `stats.storageUnit` = "MB"; technical unit, may stay "MB" in all languages).
- `countByFileType(docs, kbs, unknownLabel = "Unknown", otherLabel = "Other"): {name; value}[]`. Only counts docs inside `kbs`. Labels PDF, DOCX (docx and msword), TXT are fixed technical labels; other mime types use `otherLabel`, missing `mime_type` uses `unknownLabel`. **The page must pass translated labels:** `t("unknown")` (existing `stats.unknown`) and a new key for "Other" (e.g. `stats.otherFileType`, to add in sub-task 3). Sorted descending, capped at 15.
- `totalFileSize(docs: Document[]): number` returns **bytes** (no KB scoping). For the Total Storage card, first scope docs with the new exported helper `docsInKnowledgeBases(docs, kbs): Document[]` (matches `doc.category === kb.stored_category`), i.e. `totalFileSize(docsInKnowledgeBases(docs, kbs))`. Total Documents card should likewise use `docsInKnowledgeBases(docs, kbs).length`.
- `KnowledgeBase` is imported from `@/lib/ingestion/client`.
- Card storage formatting: the helper returns bytes, so format on the page (MB or GB via `useFormatter()`); chart values stay in MB.

### 2. Rework the Overview page
**Intent:** Replace the page content with the confirmed cards and charts, scoped to visible KBs.

**Expected outcomes:**
- The page shows 3 stat cards and 4 charts (two rows of two).
- The KB count and all charts reflect only the KBs in the sidebar.
- Custom KBs appear by name.

**Todo:**
1. In [`ui/app/(main)/stats/page.tsx`](../ui/app/(main)/stats/page.tsx) load both `/api/documents` and `/api/knowledge-bases`, preferably through the existing `useKnowledgeBases()` hook so the page also reacts to the `kb-changed` event. Keep the skeleton loading state, adjusted to 3 cards and 4 charts.
2. Remove the `DOCUMENT_TYPES` / `labelMap` logic, the area chart and the removed cards.
3. Render the cards: Total Documents, Knowledge Bases (`kbs.length`), Total Storage. Format storage in MB or GB, with the number formatted through `useFormatter()` (see [`SystemPage.tsx`](../ui/components/system/SystemPage.tsx) `formatBytes` for an existing byte-formatting helper to reuse or follow). Bytes → MB keeps the bar chart axis simple.
4. Render the charts with the existing [`BarChartCard`](../ui/components/charts/BarChartCard.tsx) and [`PieChartCard`](../ui/components/charts/PieChartCard.tsx): Documents by KB, KB Distribution, Storage by KB (set `valueLabel` to the storage unit), File Types.
5. Handle the empty state (no documents): charts render nothing, which `BarChartCard` already does. Check that `PieChartCard` behaves the same.

**Relevant context:**
- [`ui/components/charts/`](../ui/components/charts/): StatCard, BarChartCard, PieChartCard (AreaChartCard stays, since the per-KB page uses it).
- [`ui/lib/knowledge-bases/useKnowledgeBases.ts`](../ui/lib/knowledge-bases/useKnowledgeBases.ts).
- [`ui/components/layout/AppSidebar.tsx`](../ui/components/layout/AppSidebar.tsx): shows `kb.name`.

**Status:** [x] done

**Implementation notes for sub-task 3:**
- Reworked [`ui/app/(main)/stats/page.tsx`](../ui/app/(main)/stats/page.tsx) with 3 StatCards (Total Documents, Knowledge Bases, Total Storage) and 4 charts (Documents by KB, KB Distribution, Storage by KB, File Types).
- Scoped documents and metrics to visible knowledge bases via `docsInKnowledgeBases(docs, knowledgeBases)`.
- Storage is formatted in MB/GB using `useFormatter()`.
- Added the following i18n keys under `stats` across all 5 registered language files (`en.json`, `fi.json`, `sv.json`, `no.json`, `da.json`):
  - `stats.knowledgeBases`
  - `stats.totalStorage`
  - `stats.docsByKnowledgeBase`
  - `stats.knowledgeBaseDistribution`
  - `stats.storageByKnowledgeBase`
  - `stats.fileTypes`
  - `stats.storageUnit`
  - `stats.otherFileType`
- Sub-task 3 remaining work: update `overviewDescription` to KB-oriented wording, remove unused keys (`documentTypes`, `docsByCategory`, `categoryDistribution`), and fine-tune wording/translations if needed.

### 3. Update i18n (en, fi, sv)
**Intent:** All new visible text comes from the message files, per [`AGENTS.md`](../AGENTS.md).

**Expected outcomes:**
- New keys exist in `en.json`, `fi.json` and `sv.json` with real Finnish and Swedish translations.
- `npm run i18n:check` passes.

**Todo:**
1. Add keys under `stats` in [`ui/messages/en.json`](../ui/messages/en.json) (about line 330), `fi.json` and `sv.json`. Proposed keys: `knowledgeBases`, `totalStorage`, `docsByKnowledgeBase`, `knowledgeBaseDistribution`, `storageByKnowledgeBase`, `fileTypes`, `storageUnit` or similar, and an "other file type" label if used. Reuse existing `stats.unknown` and `stats.totalDocuments`.
2. Change `stats.overviewDescription` from "across all document types" to a KB-oriented wording in all three files.
3. Remove the now-unused keys `documentTypes`, `docsByCategory` and `categoryDistribution` from all three files. Keep `totalChunks`, `lastIngested` and `docsOverTime`; the per-KB page uses them. Re-grep the usage before deleting.
4. Use ICU placeholders for any text with values, and format numbers through `useFormatter()`.

**Relevant context:** [`AGENTS.md`](../AGENTS.md) i18n rules; `ui/messages/{en,fi,sv}.json`.

**Status:** [x] done

**Implementation notes:** `stats.overviewDescription` now uses KB-oriented wording in all 5 registered locales (en, fi, sv, no, da). Removed `stats.documentTypes`, `stats.docsByCategory` and `stats.categoryDistribution` from all 5 files; a re-grep showed no usage in `ui/` (the unrelated `common.documentTypes` namespace is untouched). `totalChunks`, `lastIngested` and `docsOverTime` are kept for the per-KB stats page. The plan text says en/fi/sv, but the registry has 5 languages, and all are updated.

### 4. Validate
**Intent:** Confirm nothing else broke.

**Todo:**
1. From `ui/`, run `npm run i18n:check`, `npm run lint` and `npm run build`.
2. Grep the changed files for leftover English literals and for unused imports (`DOCUMENT_TYPES`, `AreaChartCard`, and others).
3. Manually check the page with seeded and custom KBs, a user with no documents, and a Finnish and a Swedish locale.

**Status:** [x] done (items 1–2); item 3 (manual browser check) not performed

**Implementation notes:**
- `npm run i18n:check`: OK, 5 languages, 431 keys each.
- `npm run build`: passes (only existing `@position-try` CSS warnings from `carbon.css`).
- `npm run lint`: 8 errors and 9 warnings, all in files this work did not touch (`DocumentList.tsx`, `CreateKnowledgeBaseDialog.tsx`, `UploadToKnowledgeBaseDialog.tsx`, `useKnowledgeBases.ts`, `lib/llm/*`). `stats/page.tsx` and `lib/documents/stats.ts` are clean.
- Grep of `stats/page.tsx`: no `DOCUMENT_TYPES`, `AreaChartCard` or `labelMap`, and no unused imports. The only remaining literals are the technical units "MB"/"GB" in `formatStorage`.
- Manual check with seeded/custom KBs, empty user and fi/sv locales still needs a human run in the browser.

## Notes / risks
- `file_size` comes from `DOCUMENT_FILES` through a LEFT JOIN and can be missing. Treat a missing value as 0 for storage and "Unknown" for the file type.
- The `/api/documents` response is not user-scoped on the server. Scoping happens client-side by matching against the visible KBs. If strict server-side scoping is wanted, that is a separate change.
- There are no existing tests for the stats helpers. If added, put them next to `stats.ts`, but only if the project already has a test runner (none found).
