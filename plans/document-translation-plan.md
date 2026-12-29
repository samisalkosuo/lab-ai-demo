# Document Translation Plan

## Overview

Add on-demand document translation to the document detail Content view. When the user
selects a language button in the Raw / Rendered toggle bar, the document is translated
using the currently selected LLM and displayed inline. Translations are cached in
`sessionStorage` (same pattern as chat messages) so navigating away and back does not
re-trigger the LLM call within the same browser tab.

A dedicated API endpoint `POST /api/documents/[id]/translate` handles server-side
translation using the existing `LLMProvider.translate()` method. The endpoint is
intentionally document-agnostic so that future PDF support only requires adding
text-extraction logic there.

### Scope

- Markdown documents only in this phase (text is already available client-side).
- All registered languages are offered as translation targets (read from `ui/i18n/config.ts`).
- Translations survive tab navigation within the session (sessionStorage).
- Translated text is always shown as plain `<pre>` (no Rendered toggle for translations).
- A copy button copies whatever text is currently visible (Raw, Rendered, or translation).
- The endpoint enforces a configurable maximum file size (default 100 KB); returns a 413
  error with an i18n message if exceeded. The constant is defined at the top of the
  route file so it can be adjusted without searching.
- All new user-visible strings are added to all five language files (`en`, `fi`, `sv`,
  `no`, `da`).

---

## Sub-Task 1 — Translation API Endpoint

**Status:** `[x] done`

### Intent
Create `POST /api/documents/[id]/translate` — a server-side route that fetches the
document's raw file text and calls `LLMProvider.translate()` to return the translated
text. Keeping translation server-side means LLM credentials are never exposed to the
browser and the same endpoint will work for PDFs later.

### Expected Outcomes
- `POST /api/documents/[id]/translate` with body `{ targetLanguage: string, model?: string }`
  returns `{ content: string, model?: string }` (JSON, non-streaming).
- Returns 400 when `targetLanguage` is missing or not a valid registered locale code.
- Returns 502 when the upstream file fetch or LLM call fails.
- Responds with an i18n error message (via `getTranslations("errors")`) on failure.

### Todo List
1. Create `ui/app/api/documents/[id]/translate/route.ts`.
2. Parse and validate `targetLanguage` from the request body; validate against
   `locales` from `ui/i18n/config.ts`.
3. Optionally accept `model` override (same pattern as `POST /api/chat`).
4. Fetch the document's file text by calling the upstream ingestion API
   (`GET ${INGESTION_API_URL}/documents/${id}/file`) — same approach as
   `ui/app/api/documents/[id]/file/route.ts`.
5. Call `provider.translate(text, "auto", targetLanguage)` using the resolved provider.
6. Return `{ content, model }` JSON response.
7. Define `const MAX_TRANSLATE_BYTES = 100_000` at the top of the route; return 413
   with `errors.translateFileTooLarge` if the fetched file exceeds this limit.
8. Add `errors.translateMissingLanguage`, `errors.translateFailed`, and
   `errors.translateFileTooLarge` keys to all five language message files.

### Relevant Context
- `ui/app/api/documents/[id]/file/route.ts` — pattern to fetch file bytes from upstream.
- `ui/app/api/chat/route.ts` — pattern for model override and error handling.
- `ui/lib/llm/types.ts` — `LLMProvider.translate(text, sourceLang, targetLang)` already exists.
- `ui/lib/llm/index.ts` — `getLLMProvider()` / `getLLMProviderForModel()`.
- `ui/i18n/config.ts` — `locales` array to validate the language code.
- `ui/lib/config.ts` — `INGESTION_API_URL`.

---

## Sub-Task 2 — Translation State & Cache in DocumentDetail

**Status:** `[x] done`

### Intent
Manage per-language translation state inside `DocumentDetail` so that:
- Translations are fetched lazily (only when the user clicks a language button).
- Cached results survive tab switching within the session using `usePersistentState`.
- A loading/error state is shown while the LLM is working.

### Expected Outcomes
- Clicking a language button for the first time triggers the API call and shows a
  loading skeleton.
- Subsequent clicks (same language, same session) show the cached result instantly.
- An error message is shown if the API call fails, with the Raw view falling back.
- The selected view mode (including the chosen language code) is NOT persisted — it
  resets to "raw" on page reload (same behaviour as the existing Raw/Rendered toggle).

### Todo List
1. Extend the existing `viewMode` state type in `DocumentDetail` from
   `"raw" | "rendered"` to `"raw" | "rendered" | string` (language code).
2. Add a `translations` state: `Record<string, string>` keyed by locale code, persisted
   with `usePersistentState` at key `doc:${doc.document_id}:translations`.
3. Add a `translating` state: `string | null` (locale code currently being fetched).
4. Add a `translateError` state: `string | null`.
5. Implement `handleTranslate(localeCode: string)`: if the translation is already cached,
   just set `viewMode`; otherwise call `POST /api/documents/[id]/translate` with the
   currently selected model, store the result in `translations`, then set `viewMode`.
6. Pass the selected model from `useModelSelector()` into the fetch call so the
   translation uses the same model the user has chosen.

### Relevant Context
- `ui/components/documents/DocumentDetail.tsx` — component to modify.
- `ui/lib/usePersistentState.ts` — hook for sessionStorage-backed state.
- `ui/lib/context/ModelContext.tsx` — `useModelSelector()` for current model.
- `ui/components/chat/rag/useRagChat.ts` — reference for how model override is passed
  in a fetch body.

---

## Sub-Task 3 — Translation Buttons in the View Toggle Bar

**Status:** `[x] done`

### Intent
Extend the Raw / Rendered toggle bar in the Content tab with one button per registered
language. Each button shows the language's native name (e.g. "Suomi", "Svenska").
The buttons are generated dynamically from `locales` in `ui/i18n/config.ts` so adding
a new language automatically adds a new button.

### Expected Outcomes
- The toggle bar renders: `Raw | Rendered | English | Suomi | Svenska | Norsk | Dansk`
  (the language name list comes from `locales[].nativeName`).
- The active button has the same highlight style as the active Raw/Rendered button.
- While a translation is loading, the active language button shows a spinner or
  "Translating…" label.
- If a translation error occurs, the button shows an error indicator and the view
  reverts to Raw.
- Translation buttons are only shown for markdown files (same condition as the existing
  Raw/Rendered toggle). There is no Rendered toggle for translation views — translated
  text is always shown as plain `<pre>`.

### Todo List
1. Import `locales` from `ui/i18n/config.ts` into `DocumentDetail`.
2. Map `locales` to buttons after the Rendered button, each calling `handleTranslate`.
3. Apply the active style when `viewMode === locale.code`.
4. Show a loading spinner (or disabled state) on the button whose locale code matches
   `translating`.
5. Add i18n keys `documents.viewTranslation` (aria-label pattern) and
   `documents.translating` to all five language files.

### Relevant Context
- `ui/components/documents/DocumentDetail.tsx` lines 160–182 — existing toggle buttons.
- `ui/i18n/config.ts` — `locales` array with `code` and `nativeName`.
- `ui/messages/en.json` — `documents.viewRaw`, `documents.viewRendered` as reference
  key names.

---

## Sub-Task 4 — Translation Content Display

**Status:** `[x] done`

### Intent
When a language is selected and its translation is ready, render the translated text
inside the existing `ScrollArea` using the same `<pre>` style as Raw view (preserving
all markdown formatting as plain text). There is no Rendered option for translations —
plain text only.

### Expected Outcomes
- Translated text is shown in the same `ScrollArea` container as Raw/Rendered.
- The text is rendered as a `<pre>` (preserving markdown syntax exactly as received).
- A loading skeleton (same as the file-loading skeleton) appears while `translating`
  matches the current `viewMode`.
- An error string is shown in `text-destructive` style if `translateError` is set and
  `viewMode` is a language code.

### Todo List
1. Add a branch in the `ScrollArea` render block: when `viewMode` is a locale code and
   `translating === viewMode`, show the loading skeleton.
2. When `viewMode` is a locale code and `translations[viewMode]` exists, render it in a
   `<pre>` block.
3. When `viewMode` is a locale code and `translateError` is set, show the error.
4. Add i18n key `documents.translationError` to all five language files.

### Relevant Context
- `ui/components/documents/DocumentDetail.tsx` lines 183–195 — existing ScrollArea
  render block.
- `ui/messages/en.json` `documents.failedToLoadFile` — reference error string pattern.

---

## Sub-Task 5 — Copy Button for Content Areas

**Status:** `[x] done`

### Intent
Add a copy-to-clipboard button to every content display area in the Content tab: Raw,
Rendered, and each translation. This matches the copy button already present in
`RagChat` and `ChatPage`.

### Expected Outcomes
- A copy button appears in the top-right corner of the `ScrollArea` for the Content tab
  (Raw, Rendered, and translation views all share the same area so one button suffices).
- Clicking copies whichever text is currently visible (Raw `fileText`, Rendered source,
  or the cached translation string for the active language).
- The button toggles to a checkmark icon for 2 seconds after clicking (identical to the
  chat copy pattern).
- Button is hidden when content is loading or errored.

### Todo List
1. Add `copied` / `setCopied` boolean state in `DocumentDetail`.
2. Implement `handleCopy()`: `navigator.clipboard.writeText(currentText)` where
   `currentText` is `fileText` (Raw), the rendered source (Rendered), or
   `translations[viewMode]` (translation).
3. Render a `<Button variant="ghost" size="icon-sm">` with `Copy` / `Check` icon from
   `lucide-react`, positioned absolutely in the top-right of the content area wrapper.
4. Wire up the `copy` / `copied` i18n keys already present in `common.*`.

### Relevant Context
- `ui/components/chat/RagChat.tsx` lines 389–418 — exact copy button pattern to follow.
- `ui/components/chat/ChatPage.tsx` lines 86–90 — alternative copy pattern reference.
- `ui/messages/en.json` `common.copy` / `common.copied` — already exist, reuse them.

---

## Sub-Task 6 — i18n: All Language Files

**Status:** `[x] done`

### Intent
Ensure all new user-visible strings added in sub-tasks 1–5 are present in all five
language files with real translations (not English copies). This is required by the
project's `AGENTS.md` rule.

### Expected Outcomes
- `npm run i18n:check` in `ui/` exits with code 0 after all changes.
- `npm run build` in `ui/` passes.
- No new keys are present in `en.json` without a matching key in `fi.json`, `sv.json`,
  `no.json`, and `da.json`.

### New keys to add (across all files)

| Key | English value |
|---|---|
| `errors.translateMissingLanguage` | `"'targetLanguage' is required and must be a valid locale code."` |
| `errors.translateFailed` | `"Translation failed: {error}"` |
| `errors.translateFileTooLarge` | `"File is too large to translate."` |
| `documents.translating` | `"Translating…"` |
| `documents.viewTranslation` | `"Translate to {language}"` |
| `documents.translationError` | `"Translation failed: {error}"` |

### Todo List
1. Add all six keys above to `ui/messages/en.json`.
2. Add real Finnish translations to `ui/messages/fi.json`.
3. Add real Swedish translations to `ui/messages/sv.json`.
4. Add real Norwegian translations to `ui/messages/no.json`.
5. Add real Danish translations to `ui/messages/da.json`.
6. Run `npm run i18n:check` from `ui/` and confirm it passes.

### Relevant Context
- `ui/messages/en.json` — existing key structure.
- `ui/i18n/config.ts` — full list of registered locales.
- `AGENTS.md` — mandatory i18n rules.
