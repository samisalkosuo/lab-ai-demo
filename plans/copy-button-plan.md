# Copy Button — Plan

## Overview

Add a small copy-to-clipboard icon button to every chat message bubble — both user prompts and AI responses — in **Generic Chat** (`ChatPage.tsx`) and **Document Chat** (`RagChat.tsx`).

The button appears on hover next to each bubble, uses the existing `lucide-react` `Copy` / `Check` icon pattern, and copies the plain-text content of the message to the clipboard. Copied state resets after 2 seconds. All button labels/tooltips are fully internationalised across all 5 language files (en, fi, sv, da, no).

---

## Sub-Tasks

---

### Sub-Task 1 — Add i18n keys for the copy button

**Status:** [ ] pending

**Intent**  
Every user-visible tooltip/aria-label must live in the translation files. Adding the keys first avoids merge conflicts when the components reference them.

**Expected Outcomes**
- `common.copy` and `common.copied` keys exist in all 5 language files (`en`, `fi`, `sv`, `da`, `no`) with real translations.
- `npm run i18n:check` (from `ui/`) exits with code 0.

**Todo List**
1. Open `ui/messages/en.json` and add `"copy": "Copy"` and `"copied": "Copied"` under the `common` namespace.
2. Open `ui/messages/fi.json` and add `"copy": "Kopioi"` and `"copied": "Kopioitu"` under `common`.
3. Open `ui/messages/sv.json` and add `"copy": "Kopiera"` and `"copied": "Kopierat"` under `common`.
4. Open `ui/messages/da.json` and add `"copy": "Kopiér"` and `"copied": "Kopieret"` under `common`.
5. Open `ui/messages/no.json` and add `"copy": "Kopier"` and `"copied": "Kopiert"` under `common`.
6. Run `npm run i18n:check` from `ui/` and confirm it exits cleanly.

**Relevant Context**
- `ui/messages/en.json` — `common` namespace is near the top of the file.
- All 5 language files must stay in sync (project rule from `AGENTS.md`).

---

### Sub-Task 2 — Add copy button to Generic Chat (`ChatPage.tsx`)

**Status:** [ ] pending

**Intent**  
Render a small ghost icon button beside each message bubble. For user messages it sits to the left of the bubble (mirrored layout); for assistant messages it sits to the right. The button shows `Copy` on hover and briefly changes to a `Check` icon after a successful copy.

**Expected Outcomes**
- Each message row has a copy button that becomes visible on hover (`opacity-0 group-hover:opacity-100`).
- Clicking the button copies `msg.content` to the clipboard via `navigator.clipboard.writeText()`.
- The icon switches from `Copy` to `Check` for ~2 seconds, then resets.
- The button has an `aria-label` sourced from `t("common.copy")` / `t("common.copied")`.
- No regressions to the existing send, error, or loading states.

**Todo List**
1. Import `Copy`, `Check` from `lucide-react` at the top of `ChatPage.tsx`.
2. Add a `copiedId` state (`useState<number | null>(null)`) to track which message index was just copied.
3. Add a `handleCopy(content: string, index: number)` function that calls `navigator.clipboard.writeText(content)`, sets `copiedId` to `index`, and schedules a `setTimeout` to clear it after 2000 ms.
4. Add `"group"` class to the outer `div` wrapping each message (the flex row at line 107).
5. Inside each message row, render a copy `Button` (variant `"ghost"`, size `"icon-sm"`) adjacent to the bubble:
   - For **user** messages: place it to the left of the bubble (between the bubble and the left edge, since the row is `flex-row-reverse`).
   - For **assistant** messages: place it to the right of the bubble.
   - Apply `opacity-0 group-hover:opacity-100 transition-opacity` so it only appears on hover.
   - Icon: `Check` when `copiedId === i`, otherwise `Copy` (both `h-3.5 w-3.5`).
   - `aria-label` and `title`: `t("common.copied")` when copied, otherwise `t("common.copy")`.
6. Import `useTranslations` (it may already be imported; add `"common"` namespace usage).

**Relevant Context**
- `ui/components/chat/ChatPage.tsx` — message loop starts at line 106.
- `ui/components/ui/button.tsx` — `size="icon-sm"` is already defined.
- `ui/components/ui/tooltip.tsx` — optionally wrap in `<Tooltip>` for styled tooltip (use `title` attribute as a simpler alternative consistent with existing Settings2 button pattern in `RagChat.tsx`).

---

### Sub-Task 3 — Add copy button to Document Chat (`RagChat.tsx`)

**Status:** [ ] pending

**Intent**  
Mirror the same copy behaviour in the `MessageItem` component inside `RagChat.tsx`. The component is a standalone function — it needs its own local `copiedId` state (or a simple boolean since there is one message per instance).

**Expected Outcomes**
- User message bubbles in `RagChat` show a copy button on hover (positioned the same as in Generic Chat).
- Assistant message content bubbles also show a copy button on hover. The copy target is `m.content` (plain text, without markdown formatting).
- Behaviour (icon swap, 2 s reset, aria-label) is identical to the Generic Chat implementation.
- The `MessageItem` component signature stays the same.

**Todo List**
1. Import `Copy`, `Check` from `lucide-react` in `RagChat.tsx` (add to existing lucide import line).
2. Inside the `MessageItem` function add a `copied` boolean state (`useState(false)`) and a `handleCopy` function.
3. For the **user bubble** (lines 387–395): add `"group"` to the outer `div`, then render the copy button to the left of the bubble (same mirrored position as ChatPage).
4. For the **assistant content bubble** (lines 441–449, the `rounded-lg border bg-muted` div): wrap the bubble div in a relative container with `"group"` class, then position the copy button to the top-right corner of the bubble using `relative` + `absolute top-1.5 right-1.5` — or simply append it after the bubble div at the same level, consistent with the approach used in Sub-Task 2.
5. Ensure the copy button is only shown when `m.content` is non-empty (skip during skeleton loading state).
6. Use `t("copy")` / `t("copied")` — note `MessageItem` already calls `useTranslations("rag")`, so either add the copy keys to the `rag` namespace OR switch to `useTranslations("common")` for those two strings. Prefer `common` to avoid duplication.

**Relevant Context**
- `ui/components/chat/RagChat.tsx` — `MessageItem` starts at line 382.
- The assistant content bubble is at lines 441–449.
- The component calls `useTranslations("rag")` — a second `useTranslations("common")` call is fine in the same component (next-intl supports multiple calls per component).

---

### Sub-Task 4 — Validation

**Status:** [ ] pending

**Intent**  
Confirm all checks pass before marking the feature complete.

**Expected Outcomes**
- `npm run i18n:check` passes (all 5 language files in sync, no missing keys).
- `npm run build` passes from `ui/` (type-check + Next.js build).
- `npm run lint` shows no new warnings or errors.

**Todo List**
1. From `ui/`, run `npm run i18n:check` — fix any key mismatches.
2. From `ui/`, run `npm run build` — fix any TypeScript or build errors.
3. From `ui/`, run `npm run lint` — fix any lint warnings.
