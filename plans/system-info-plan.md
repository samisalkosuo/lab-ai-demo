# System Info Feature Plan

## Top-Level Overview

Expose runtime configuration information inside the UI so users can see at a glance which LLM
provider and model are active — both in the Chat page header and on a dedicated System page
accessible from the sidebar.

**Two surfaces:**

1. **Chat page header** — replace the static "Ask anything — powered by the configured AI backend."
   description with a live badge showing `provider · model` for the chat feature (e.g. `ollama · qwen2.5:3b`).

2. **System page** (`/system`) — a new page reachable from a "System" nav entry at the bottom of
   the sidebar (between Tools and the version badge). Shows a structured table of all non-secret
   runtime config: Ingestion API URL, per-feature LLM provider/model, and the Ingestion API's own
   health data (DB, embedding provider, its LLM provider).

**Approach:**
- Add a new `GET /api/system` BFF route that reads server-side config (`getLLMConfig`) and returns
  a safe payload — provider names, model IDs, URLs only. API keys and auth strings are never exposed.
- Both the Chat page and the System page call this route client-side.

**Non-goals:**
- Exposing API keys, passwords, or auth tokens in any form
- Real-time polling / auto-refresh (single fetch on mount is sufficient)
- Editing config from the UI

---

## Sub-Task 1 — Add `GET /api/system` route

**Intent:** Create a server-side API route that assembles all safe (non-secret) runtime config
into a single JSON response. This is the single source of truth for both the Chat header badge
and the System page.

**Expected Outcomes:**
- `GET /api/system` returns JSON with shape:
  ```json
  {
    "ingestionApiUrl": "http://localhost:8000",
    "features": {
      "chat":      { "provider": "ollama", "model": "qwen2.5:3b", "url": "http://localhost:8080" },
      "documents": { "provider": "watsonx", "model": "ibm/granite-3-3-8b-instruct", "url": "" }
    }
  }
  ```
- The `url` field is populated for all providers (Ollama, watsonx, OpenAI base URL)
- No API keys, passwords, or auth strings appear in the response

**Todo List:**
1. Create `ui/app/api/system/route.ts`
2. Import `getLLMConfig`, `INGESTION_API_URL` from `@/lib/config`
3. For each feature (`"chat"`, `"documents"`), call `getLLMConfig(feature)` and pick:
   - `provider`
   - `model` — whichever of `ollamaModel` / `watsonxModelId` / `openAiModel` matches the provider
   - `url` — `ollamaUrl` for Ollama, `WATSONX_URL` for watsonx, `"https://api.openai.com"` for OpenAI
4. Return `NextResponse.json({ ingestionApiUrl, features })`

**Relevant Context:**
- `getLLMConfig(feature)` from `ui/lib/config.ts` — returns `{ provider, ollamaUrl, ollamaModel, ollamaAuth, watsonxModelId, openAiModel }`
- `INGESTION_API_URL`, `WATSONX_URL` from `ui/lib/config.ts`
- Pattern: `ui/app/api/health/route.ts` (simple GET, no auth)

**Status:** [ ] pending

---

## Sub-Task 2 — Show model info in Chat page header

**Intent:** Replace the static subtitle in the Chat page with a live provider+model badge that
fetches from `/api/system` on mount.

**Expected Outcomes:**
- Chat page header shows: title "Chat" + a small badge/pill like `ollama · qwen2.5:3b`
- While loading, a subtle skeleton placeholder is shown
- If the fetch fails, the subtitle falls back to the static text (graceful degradation)
- The badge uses existing Tailwind colour tokens; no new design elements needed

**Todo List:**
1. In `ui/components/chat/ChatPage.tsx`, add state: `modelInfo: { provider: string; model: string } | null`
2. `useEffect` on mount: `fetch("/api/system")` → extract `features.chat.provider` and `features.chat.model`
3. Render in the header `<p>` area:
   - Loading: `<Skeleton className="h-4 w-40" />`
   - Loaded: provider label + `·` + model name, styled as muted text with a small `Cpu` or `Zap` icon prefix
   - Error / null: keep the original static fallback text

**Relevant Context:**
- File: `ui/components/chat/ChatPage.tsx` lines 69–74 (header section)
- `Skeleton` already imported; add `Cpu` from `lucide-react`
- Response shape from Sub-Task 1: `data.features.chat.{ provider, model }`

**Status:** [ ] pending

---

## Sub-Task 3 — Build the System page component

**Intent:** Create a `/system` page that displays all non-secret runtime configuration in a
clean, readable layout — useful for operators confirming what the deployed app is pointed at.

**Expected Outcomes:**
- `/system` shows three sections:
  1. **Backend** — Ingestion API URL and live health data (status, DB, embedding provider, its LLM)
  2. **Chat LLM** — provider, model, URL (if Ollama)
  3. **Documents LLM** — provider, model, URL (if Ollama)
- Health data is fetched from the existing `/api/health`; LLM config from `/api/system`
- Each section is a simple card with key–value rows, consistent with the app's existing card style
- Loading skeletons shown while data is being fetched
- If a fetch fails, the section shows an inline error note rather than crashing

**Todo List:**
1. Create `ui/components/system/SystemPage.tsx` as a `"use client"` component
2. Fetch both `/api/system` and `/api/health` on mount (parallel `Promise.all`)
3. Section 1 — Backend: show `ingestionApiUrl` (from `/api/system`) and health fields
   (`status`, `db`, `embedding_provider`, `llm_provider`) from `/api/health`
4. Section 2 — Chat LLM: show `features.chat.provider`, `features.chat.model`, and `features.chat.url`
5. Section 3 — Documents LLM: same fields from `features.documents`
6. Use `Card` from `@/components/ui/card` for each section, matching existing page style
7. Create `ui/app/system/page.tsx` — thin server wrapper that renders `<SystemPage />`

**Relevant Context:**
- Existing card/stat pattern: `ui/components/charts/StatCard.tsx` and `ui/app/stats/page.tsx`
- `Card` is available at `ui/components/ui/card.tsx`
- Health data shape: `{ status, db, embedding_provider, llm_provider }` from `ui/lib/ingestion/client.ts`

**Status:** [ ] pending

---

## Sub-Task 4 — Add System nav entry to the sidebar

**Intent:** Add a "System" nav item at the bottom of the sidebar, above the version badge, so
users can reach `/system` from anywhere in the app.

**Expected Outcomes:**
- Sidebar bottom area shows a "System" link with a `Settings` or `Info` icon, above the version badge
- Item highlights when `/system` is the active route
- The existing version badge stays below it

**Todo List:**
1. Open `ui/components/layout/AppSidebar.tsx`
2. Import `Info` from `lucide-react`
3. In the `mt-auto` bottom section, add a `NavItem` with `href="/system"`, `icon=<Info>`, `label="System"` above the existing version `<div>`
4. Add a `Separator` between the Tools section and the bottom `mt-auto` area (one already exists implicitly via mt-auto; confirm visually — add a `<Separator />` above the `mt-auto` div if not present)

**Relevant Context:**
- File: `ui/components/layout/AppSidebar.tsx` lines 143–152 (bottom area)
- `NavItem` handles active state automatically

**Status:** [ ] pending

---

## Implementation Notes

- Sub-Task 1 must be done first (both Sub-Tasks 2 and 3 depend on it)
- Sub-Tasks 2, 3, 4 can be done in any order after Sub-Task 1
- `/api/system` never exposes secrets — only provider names, model IDs, and non-auth URLs
- The `model` field in the API response is resolved server-side so the client doesn't need to know which provider-specific field (`ollamaModel` vs `watsonxModelId`) to read
