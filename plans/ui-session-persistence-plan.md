# UI Per-Tab Session Persistence Plan

## Overview

**Goal:** In the Next.js app under `ui/`, remember filters, chat conversations and typed (draft) input when the user navigates to another page and comes back. The data is scoped to one browser tab and one logged-in session. Logout (and a fresh login) starts empty.

**Root cause:** All of this state lives in React `useState` inside components that unmount on navigation:
- Filters, panel open/closed, RAG chat → [`DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx) (`filter`, `panelOpen`, `useRagChat()`)
- Chat messages, top-K, analyze settings → [`useRagChat.ts`](../ui/components/chat/rag/useRagChat.ts)
- Draft text → `input` / `showSettings` in [`RagChat.tsx`](../ui/components/chat/RagChat.tsx) (line 110) and `input` in [`ChatPage.tsx`](../ui/components/chat/ChatPage.tsx) (line 23)
- Per-document chat → [`DocumentDetail.tsx`](../ui/components/documents/DocumentDetail.tsx) (`useRagChat()`)

**Approach:** Use browser `sessionStorage` (per-tab by definition; separate tabs, windows, browsers and machines never share it). Add a small client-side persistence helper and a `usePersistentState`-style hook, then back the existing state with it. No server storage, no new dependencies.

**Scope decisions (confirmed by user):**
1. Per document type: filters (text, metadata fields, sortBy), chat panel open/closed, RAG chat messages, topK, analyze settings, chat draft.
2. Per document (keyed by `document_id`): Chat tab messages and draft.
3. General `/chat` page: messages and draft.
4. A reply still streaming when the user navigates away is aborted by existing code (`useRagChat` unmount cleanup) and is stored as status `stopped` with its partial text. Accepted.

**Session-boundary design:**
- Every key is namespaced with the logged-in username, e.g. `aidemo:<username>:<feature>:<id>`. Another user logging in on the same tab cannot see previous data.
- Clear all `aidemo:*` keys on logout (client-side, before the logout server action submits) and whenever the `/login` page is shown. The second case covers expired sessions and a login after the tab was left open.
- Note: browser "Duplicate tab" copies sessionStorage into the new tab at creation time; after that the two tabs are independent. This is standard browser behaviour and is acceptable. A tab opened from a link or typed URL starts empty.

**Non-goals:** persistence across browser restarts or tabs, server-side storage of conversations, syncing between tabs, changing the pagination page.

```mermaid
flowchart LR
    A[Component state] -->|hydrate on mount| B[sessionStorage keyed by user and feature]
    A -->|write on change| B
    C[Logout click] -->|clear aidemo keys| B
    D[Login page mount] -->|clear aidemo keys| B
```

---

## Sub-Tasks

### 1. Storage helper and username context

**Intent:** Provide one reusable, SSR-safe way to read/write/clear namespaced sessionStorage, and make the username available to client components.

**Expected Outcomes:**
- A helper module with get/set/remove/clear-all functions that are no-ops on the server and tolerate JSON parse errors and storage quota/availability errors.
- A client hook (e.g. `usePersistentState(key, initial)`) that returns state like `useState`, hydrates from storage after mount (avoiding hydration mismatch), and writes on change.
- The username from the server layout reaches client components via a small React context provider.

**Todo List:**
- [x] Create `ui/lib/session-store.ts` (key prefix `aidemo:`, `buildKey(username, ...parts)`, safe get/set/remove, `clearAllSessionState()`).
- [x] Create a client hook file (e.g. `ui/lib/usePersistentState.ts`) that hydrates in an effect and only writes after hydration has completed (so initial defaults do not overwrite stored data).
- [x] Create a `SessionUserProvider` client component + `useSessionUser()` hook; wrap children in [`ui/app/(main)/layout.tsx`](../ui/app/(main)/layout.tsx) using `session.user.name`.
- [x] If no username is available, skip persistence (state behaves as today).

**Relevant Context:** `ui/app/(main)/layout.tsx` already calls `auth()` and passes `username` to `Header`; follow its `"use client"` file conventions and `@/` import alias.

**Status:** `[x] done`

---

### 2. Persist document-list filters and panel state

**Intent:** Keep the metadata filters and chat-panel visibility when leaving and returning to `/documents/[type]`.

**Expected Outcomes:**
- Filter text, metadata fields and sort order are restored per document type (building-inspection and doctor-visit remembered independently).
- Chat panel open/closed state is restored.
- The filtered document count and the chat scope/scope label recompute correctly from restored filters.

**Todo List:**
- [x] In `DocumentsWithChat`, replace `useState` for `filter` and `panelOpen` with the persistent hook, key by `config.slug`.
- [x] Verify that `DocumentList` still resets page to 0 on filter change without clobbering restored filters, and that `onFilteredCountChange` still fires after documents load.
- [x] Make sure a restored filter whose field keys no longer exist in `config.filterFields` does not break `FilterBar`/`applyFilters` (fall back to defaults on invalid shape).

**Relevant Context:** [`DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx), [`DocumentList.tsx`](../ui/components/documents/DocumentList.tsx) (`DEFAULT_FILTER` line 13, controlled/uncontrolled filter lines 79-82), [`FilterBar.tsx`](../ui/components/documents/FilterBar.tsx).

**Status:** `[x] done`

---

### 3. Persist RAG chat state (messages, settings, draft)

**Intent:** Make `useRagChat` and `RagChat` remember the conversation, settings and typed draft, for both the list-page chat and the per-document chat.

**Expected Outcomes:**
- `useRagChat` accepts a persistence key (optional; no key means current behaviour) and persists `messages`, `topK`, `analyzeSettings`.
- `nextId` is restored to max id + 1 so new messages do not collide with restored ones.
- Any message restored with status `streaming` is normalised to `stopped` (covers the navigate-away-while-streaming case, whichever of unmount or unload happens first).
- The `input` draft (and optionally `showSettings`) in `RagChat` is persisted under the same key; it is cleared after a question is sent, as today.
- `clear()` also removes the stored conversation.
- `modelInfo` is not persisted (re-fetched on mount).
- Document list page uses key `rag:list:<slug>`; document detail uses `rag:doc:<document_id>`.

**Todo List:**
- [x] Add optional `persistKey` parameter to `useRagChat()`; hydrate and persist the fields above using the Task 1 hook.
- [x] Normalise restored `streaming` statuses to `stopped` and recompute `nextId`.
- [x] Persist the draft input: either lift `input` into the controller or persist it inside `RagChatView` using a key derived from the controller. Prefer the smaller change.
- [x] Pass `persistKey` from `DocumentsWithChat` (`rag:list:<slug>`) and `DocumentDetail` (`rag:doc:<document_id>`).
- [x] Confirm the unmount abort effect (line 138) still lets the partial text be saved before storage is written (write on every state change, not only on unmount).
- [x] Throttle or debounce storage writes during token streaming if needed to avoid a write per token (keep simple; final state must always be written).

**Relevant Context:** [`useRagChat.ts`](../ui/components/chat/rag/useRagChat.ts) (state lines 116-122, abort effect 138, `clear` 305), [`RagChat.tsx`](../ui/components/chat/RagChat.tsx) (`OwnedRagChat` line 82 for uncontrolled use, `input` line 110, `ask` line 128), [`DocumentDetail.tsx`](../ui/components/documents/DocumentDetail.tsx) (line 22).

**Status:** `[x] done`

---

### 4. Persist the general `/chat` page

**Intent:** Remember the non-RAG chat conversation and draft.

**Expected Outcomes:**
- `messages` and `input` in `ChatPage` are restored after navigating away and back.
- Error and loading state are not persisted. If a request was in flight, the user message is kept and the page shows no stuck spinner.

**Todo List:**
- [x] Use the persistent hook in `ChatPage` for `messages` and `input` with key `chat:general`.
- [x] Confirm the loading flag cannot remain true after restore.

**Relevant Context:** [`ChatPage.tsx`](../ui/components/chat/ChatPage.tsx) lines 21-27, `handleSubmit` lines 47-83.

**Status:** `[x] done`

---

### 5. Clear state on logout and login

**Intent:** Enforce the session boundary: logout and fresh login must start from scratch.

**Expected Outcomes:**
- Clicking sign out clears all `aidemo:*` keys in the tab, then the existing `logout` server action proceeds.
- Visiting `/login` (including after session expiry) clears all `aidemo:*` keys.
- Keys are username-namespaced, so a different user on the same tab never sees prior data.

**Todo List:**
- [x] In [`Header.tsx`](../ui/components/layout/Header.tsx), add an `onSubmit` handler on the logout `<form>` (line 92) that calls `clearAllSessionState()` without preventing the action.
- [x] Add a tiny client component (e.g. `ClearSessionState`) that calls `clearAllSessionState()` in an effect, and render it in [`ui/app/login/page.tsx`](../ui/app/login/page.tsx) (the page is a server component, so keep it separate).

**Relevant Context:** logout server action in `ui/app/actions/auth.ts`; login page flow in `ui/app/login/page.tsx`.

**Status:** `[x] done`

---

### 6. Verification and documentation

**Intent:** Verify behaviour end to end and document it.

**Expected Outcomes:**
- Lint, typecheck and build pass for `ui/`.
- Manual scenarios pass (below).
- `ui/README.md` has a short note on the per-tab persistence behaviour.

**Manual scenarios:**
- Building inspections: set filters, open chat, ask a question, type an unsent draft, go to Stats, Chat, another document type, then back. Filters, panel, messages and draft are restored.
- Doctor visits and building inspections keep independent filters and chats.
- Open a document detail, chat in its tab, navigate away, return. The conversation is restored. A different document has its own chat.
- General `/chat` conversation and draft survive navigation.
- Navigate away mid-stream: the partial answer is shown as stopped on return.
- Open a second tab: it starts empty and its changes do not affect the first tab.
- Sign out, sign in again: everything is empty. Sign in as a different user: nothing from the previous user.
- Hard refresh in the same tab keeps state (sessionStorage); closing the tab discards it.

**Todo List:**
- [x] Run lint, typecheck and build in `ui/` (check scripts in `ui/package.json`).
- [x] Execute the manual scenarios above.
- [x] Add a short section to `ui/README.md`.

**Relevant Context:** `ui/package.json`, `ui/README.md` (features and demo script sections).

**Status:** `[x] done`
