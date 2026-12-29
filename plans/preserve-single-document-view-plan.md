# Preserve Single Document View Plan

## Overview

**Goal:** Preserve the single document view when navigating away from a knowledge base (e.g., to Stats/Overview, Chat, or another knowledge base) and returning. Returning to `/knowledge-bases/[slug]` should restore the active single document view instead of showing the document list overview, while preserving existing metadata filters and open chat panel behavior.

**Current Behavior:**
- Filter state (`docs:${slug}:filter`) and chat panel open state (`docs:${slug}:panel`) are persisted in `sessionStorage` per knowledge base.
- Single document selection is URL-based (`/knowledge-bases/[slug]/[id]`).
- When a user navigates away and clicks a knowledge base link in the sidebar or navigates to `/knowledge-bases/[slug]`, the user lands on the document list overview page rather than the single document they were viewing.

**Proposed Solution:**
- Persist the currently active document ID per knowledge base in `sessionStorage` (`docs:${slug}:activeDocId`).
- When visiting `/knowledge-bases/[slug]`, check if an active document ID is stored in `sessionStorage`. If present, automatically redirect to `/knowledge-bases/[slug]/[activeDocId]`.
- When the user explicitly navigates back to the overview list (via the back chevron, breadcrumbs, or browser back button), clear `docs:${slug}:activeDocId` so the overview page is displayed and subsequent visits return to the overview.

---

## Sub-Tasks

### 1. Active document state persistence and tracking

**Intent:** Track and remember the active document ID per knowledge base in `sessionStorage` when viewing a document detail page, and clear it when the user explicitly navigates back to the overview or navigates back via browser history.

**Expected Outcomes:**
- When viewing `/knowledge-bases/[slug]/[id]`, the active document ID is stored in `sessionStorage` under `docs:${slug}:activeDocId`.
- The active document's selected tab (`content`, `metadata`, `chunks`, `chat`) and content view mode (`raw`, `rendered`, or translation language) are persisted in `sessionStorage` under `doc:${id}:tab` and `doc:${id}:viewMode`.
- When the user clicks the back chevron button or the knowledge base breadcrumb link in the document detail view, the active document ID is cleared from `sessionStorage` before navigating back to `/knowledge-bases/[slug]`.
- When the user uses browser back navigation (`popstate`), the active document ID is cleared so the overview page does not bounce back into the document detail view.

**Todo List:**
- [x] Save `docs:${slug}:activeDocId` in `sessionStorage` on mount of the document detail view (`DocumentDetail.tsx` or a dedicated hook).
- [x] Persist selected document tab (`doc:${id}:tab`) and translation / content viewMode (`doc:${id}:viewMode`) in `sessionStorage`.
- [x] Handle `popstate` events on the document detail page to clear `docs:${slug}:activeDocId` when browser back/forward history navigation occurs.
- [x] Update detail page navigation elements (back chevron button and breadcrumb link) to clear `docs:${slug}:activeDocId` on click when returning to the overview.

**Relevant Context:**
- [`DocumentDetail.tsx`](../ui/components/documents/DocumentDetail.tsx)
- [`KnowledgeBaseDocumentDetailPage`](../ui/app/(main)/knowledge-bases/[slug]/[id]/page.tsx)
- [`session-store.ts`](../ui/lib/session-store.ts)
- [`usePersistentState.ts`](../ui/lib/usePersistentState.ts)

**Status:** `[x] done`

---

### 2. Knowledge base overview redirect to active document

**Intent:** Automatically restore the single document view when landing on `/knowledge-bases/[slug]` if an active document is stored for that knowledge base.

**Expected Outcomes:**
- When a user lands on `/knowledge-bases/[slug]`, if `docs:${slug}:activeDocId` exists in `sessionStorage`, client automatically redirects (via `router.replace`) to `/knowledge-bases/[slug]/[activeDocId]`.
- If no active document is set in `sessionStorage`, the document list overview renders normally.
- Prevent layout flash / flicker during client hydration and redirect.

**Todo List:**
- [x] Check `docs:${slug}:activeDocId` in `sessionStorage` on mount of the knowledge base page / `DocumentsWithChat`.
- [x] If an active document ID is found, redirect to `/knowledge-bases/${slug}/${activeDocId}` using `router.replace`.
- [x] Ensure smooth transition without UI flickering when redirecting.

**Relevant Context:**
- [`DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx)
- [`KnowledgeBasePage`](../ui/app/(main)/knowledge-bases/[slug]/page.tsx)

**Status:** `[x] done`

---

### 3. Validation and testing

**Intent:** Validate that all i18n checks, build checks, and navigation flows work without regressions.

**Expected Outcomes:**
- `npm run i18n:check`, `npm run build`, and `npm run lint` in `ui/` succeed with zero errors.
- Navigation flows (KB list -> Document -> Navigate away -> Return to KB -> Single document view restored) work seamlessly.
- Explicit exit flows (Breadcrumb / Back button / Browser back button) reset the view to overview as expected.

**Todo List:**
- [x] Run `npm run i18n:check` in `ui/`.
- [x] Run `npm run build` in `ui/`.
- [x] Run `npm run lint` in `ui/`.
- [x] Verify usability across all knowledge bases and sidebar navigation.

**Relevant Context:**
- [`AGENTS.md`](../AGENTS.md)

**Status:** `[x] done`
