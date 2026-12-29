# Plan: Ollama Model Selector

## Overview

Refactor the UI app so that the active Ollama model can be selected at runtime by the user from a dropdown in the header. The selected model persists in a browser cookie (client-side only — no server state). All LLM API calls use the model name sent from the client on each request. The per-feature (`chat` / `documents`) split is collapsed into a single unified LLM configuration. The env var `OLLAMA_CHAT_MODEL` is renamed to `OLLAMA_DEFAULT_MODEL`.

This refactoring also establishes an **extensible provider abstraction** so that future providers (OpenAI, OpenShift AI, etc.) can be added by implementing a single interface — the model-listing and model-selection capabilities are baked into the abstraction from day one.

### Scope
- **In scope:** Ollama provider only for dynamic model listing. WatsonX is not touched.
- **In scope:** Header model selector dropdown (provider label + model name), `GET /api/ollama/models` endpoint, System page refresh button, loaded-model status with VRAM size and `expires_at`.
- **Out of scope:** Pulling or deleting models from the UI, watsonx/openai model selection (future work).

### Key design decisions
- **Single global model:** `LLMFeature` (`chat` / `documents`) is removed. All calls use one provider config.
- **Client persistence:** Selected model stored in a browser cookie (`SELECTED_MODEL`). No server-side session state.
- **Request-time model override:** Chat API routes accept an optional `model` field in the request body; the server uses it if present, otherwise falls back to `OLLAMA_DEFAULT_MODEL`.
- **Embedding filter:** When listing models from `/api/tags`, the UI filters out any model whose name or family contains `embed` (case-insensitive).
- **Refresh on System page:** A "Refresh models" button calls `GET /api/ollama/models` and updates the displayed list. The System page shows currently loaded models with VRAM size and `expires_at`.
- **Extensible provider interface:** A `ModelListingProvider` interface (sub-task 0) decouples model-listing capability from the chat interface. Ollama implements it now; other providers implement it later.
- **Provider label in header:** The selector trigger shows `<provider> · <model>` (e.g. `ollama · qwen2.5:3b ▾`). Provider name comes from `/api/system`.
- **Uniform System page UI:** The System page LLM card is identical regardless of provider. For providers that do not yet implement model listing, the card shows the configured model as read-only with the refresh button disabled.

---

## Sub-Tasks

---

### Sub-task 0 — Define `ModelListingProvider` interface

**Status:** `[x] done`

**Intent:** Introduce a `ModelListingProvider` interface that any LLM provider can implement to expose runtime model listing. This is the extensibility seam — adding a new provider later (OpenAI, OpenShift AI) means implementing this interface, not changing the core UI logic.

**Expected Outcomes:**
- A new interface `ModelListingProvider` in `ui/lib/llm/types.ts`:
  ```ts
  export interface ModelInfo {
    name: string;
    sizeVram: number | null;   // bytes, null if not loaded
    expiresAt: string | null;  // ISO datetime, null if not loaded
    loaded: boolean;
  }

  export interface ModelListingProvider {
    listModels(): Promise<ModelInfo[]>;
  }
  ```
- A type-guard `isModelListingProvider(p: unknown): p is ModelListingProvider` exported from `ui/lib/llm/types.ts`.
- `OllamaProvider` in `ui/lib/llm/ollama.ts` implements `ModelListingProvider` (calls `GET {baseUrl}/admin/api/models`, filters embedding models, maps to `ModelInfo[]`).
- The existing `LLMProvider` interface is unchanged — `ModelListingProvider` is a separate optional capability.
- `WatsonxProvider` and any other existing providers do NOT need to implement it now.

**Todo List:**
1. Add `ModelInfo` type and `ModelListingProvider` interface to `ui/lib/llm/types.ts`.
2. Add `isModelListingProvider(p: unknown): p is ModelListingProvider` type-guard to `ui/lib/llm/types.ts`.
3. In `ui/lib/llm/ollama.ts`: implement `ModelListingProvider` — add `listModels()` method that fetches `/admin/api/models` with Basic Auth, filters embedding models, maps to `ModelInfo[]`. Handle errors by returning `[]`.
4. No i18n changes needed.

**Relevant Context:**
- `ui/lib/llm/types.ts` — existing `LLMProvider`, `ChatMessage`, `ChatResponse` types
- `ui/lib/llm/ollama.ts` — existing auth header pattern
- `local/ollama-openapi.yaml` `/admin/api/models` — `AdminModelInfo` schema (`name`, `loaded`, `size_vram`, `expires_at`, `details.family`)
- Embedding filter: exclude where `name` or `details.family` contains `"embed"` (case-insensitive)

---

### Sub-task 1 — Rename env var and simplify config

**Status:** `[x] done`

**Intent:** Rename `OLLAMA_CHAT_MODEL` → `OLLAMA_DEFAULT_MODEL` everywhere and collapse the per-feature `LLMFeature` split into a single `getLLMConfig()` / `getLLMProvider()` call with no feature argument.

**Expected Outcomes:**
- `ui/lib/config.ts` exports `OLLAMA_DEFAULT_MODEL` (renamed from `OLLAMA_CHAT_MODEL`).
- `LLMFeature`, `getLLMConfig(feature)`, and all per-feature prefixed logic are removed.
- `getLLMProvider()` takes no arguments and returns a single provider instance.
- `config.ini` references `ENV_OLLAMA_DEFAULT_MODEL` instead of `ENV_OLLAMA_CHAT_MODEL`.
- All call sites (`/api/chat/route.ts`, `/api/chat/rag/route.ts`, `/api/llm/test/route.ts`, `/api/system/route.ts`) updated.
- `OllamaProvider` constructor still accepts an optional `model` override (used at call-time in sub-task 3).

**Todo List:**
1. In `ui/lib/config.ts`: rename `OLLAMA_CHAT_MODEL` constant to `OLLAMA_DEFAULT_MODEL` (reads env `OLLAMA_DEFAULT_MODEL`). Remove `LLMFeature` type, `getLLMConfig(feature)`, and `prefixed()` helper if no longer used elsewhere.
2. In `ui/lib/llm/index.ts`: remove the `feature` parameter and `_instances` Map; simplify to a single cached instance; pass `OLLAMA_DEFAULT_MODEL` directly from config.
3. Update `ui/app/api/chat/route.ts`, `ui/app/api/chat/rag/route.ts`, `ui/app/api/llm/test/route.ts` — remove feature arguments from `getLLMProvider()` calls.
4. Update `ui/app/api/system/route.ts` — remove the two `featureInfo("chat")` / `featureInfo("documents")` calls; return a single LLM info object.
5. In `config.ini`: rename `ENV_OLLAMA_CHAT_MODEL` → `ENV_OLLAMA_DEFAULT_MODEL`.
6. Run `npm run build` in `ui/` to confirm no type errors.

**Relevant Context:**
- `ui/lib/config.ts` lines 39–96
- `ui/lib/llm/index.ts` — `getLLMProvider` factory
- `ui/app/api/system/route.ts` — `featureInfo()` function
- `config.ini` lines 101–126

---

### Sub-task 2 — New `GET /api/ollama/models` server route

**Status:** `[x] done`

**Intent:** Add a Next.js API route that delegates to `OllamaProvider.listModels()` (the `ModelListingProvider` interface from sub-task 0) and returns the model list to the browser. The route is the single data source for both the header dropdown and the System page.

**Expected Outcomes:**
- `GET /api/ollama/models` returns `{ models: ModelInfo[] }` — non-embedding models sorted alphabetically by name. `ModelInfo` includes `name`, `loaded`, `sizeVram`, `expiresAt`.
- Auth and URL are resolved server-side via `OLLAMA_AUTH` / `OLLAMA_URL`; never sent to the browser.
- The route uses `getLLMProvider()` and checks `isModelListingProvider()` — if the configured provider does not implement listing, it returns `{ models: [] }` gracefully.
- On any fetch error, returns `{ models: [] }` with status 200.
- Add i18n key `errors.ollamaUnreachable` in all locale files.

**Todo List:**
1. Create `ui/app/api/ollama/models/route.ts`.
2. Call `getLLMProvider()`, check `isModelListingProvider(provider)` — if true, call `provider.listModels()`, else return `{ models: [] }`.
3. Return sorted `ModelInfo[]` as `{ models }`.
4. Handle errors gracefully (return `{ models: [] }`).
5. Add i18n key `errors.ollamaUnreachable` in all 5 locale files.
6. Run `npm run i18n:check`.

**Relevant Context:**
- `ui/lib/llm/types.ts` — `ModelInfo`, `ModelListingProvider`, `isModelListingProvider` (from sub-task 0)
- `ui/lib/llm/ollama.ts` — `listModels()` impl (from sub-task 0)
- `ui/lib/llm/index.ts` — `getLLMProvider()` (from sub-task 1)
- `ui/app/api/system/route.ts` — pattern for a simple GET route

---

### Sub-task 3 — Accept per-request model override in chat routes

**Status:** `[x] done`

**Intent:** Allow the client to pass a `model` string in the request body so that the selected model (from the cookie) is honoured per LLM call. The server uses this model name instead of `OLLAMA_DEFAULT_MODEL`.

**Expected Outcomes:**
- `POST /api/chat` accepts optional `body.model: string`. If present, a new `OllamaProvider` (or any provider) is instantiated with that model.
- `POST /api/chat/rag` also accepts optional `body.model: string` and passes it through.
- `POST /api/llm/test` accepts optional `body.model: string` for testing a specific model.
- `OllamaProvider` already supports a `model` constructor arg — no changes needed there; the factory just needs to allow creating a fresh instance with a given model name.
- The `getLLMProvider()` factory is extended with an optional `modelOverride` parameter (or a new `getLLMProviderWithModel(model)` helper) that bypasses the cache and creates a provider for the given model.

**Todo List:**
1. In `ui/lib/llm/index.ts`: export a `getLLMProviderForModel(model: string): LLMProvider` helper that creates an OllamaProvider (or the configured provider) using the given model name, without caching.
2. In `ui/app/api/chat/route.ts`: read optional `body.model`; if present, call `getLLMProviderForModel(model)`, else `getLLMProvider()`.
3. In `ui/app/api/chat/rag/route.ts`: read optional `body.model` from the validated request; pass to `getLLMProviderForModel` the same way.
4. In `ui/app/api/llm/test/route.ts`: read optional `body.model`; pass to provider.
5. Update `RagChatRequest` type in `ui/lib/rag/types.ts` to include optional `model?: string`.
6. Run `npm run build` in `ui/`.

**Relevant Context:**
- `ui/lib/llm/ollama.ts` — `OllamaProvider` constructor accepts `model`
- `ui/lib/llm/index.ts` — current factory
- `ui/app/api/chat/route.ts`, `ui/app/api/chat/rag/route.ts`, `ui/app/api/llm/test/route.ts`
- `ui/lib/rag/types.ts` — `RagChatRequest` type

---

### Sub-task 4 — Client-side model store (cookie)

**Status:** `[x] done`

**Intent:** Create a thin client-side store that reads and writes the selected model to a browser cookie (`SELECTED_MODEL`). This is the single source of truth for the currently active model in the browser. No server state is involved.

**Expected Outcomes:**
- A `ui/lib/model-store.ts` (or similar) exposes:
  - `getSelectedModel(): string | null` — reads the cookie
  - `setSelectedModel(model: string): void` — writes the cookie
- A React context / hook `useModelSelector()` exposes `{ models, selectedModel, setSelectedModel, loading }` to components.
  - On mount it calls `GET /api/ollama/models` to populate `models[]`.
  - It reads the cookie for `selectedModel`; if the stored value is not in the list it falls back to the first model.
  - `setSelectedModel` writes both the state and the cookie.
- The context provider is added to the main layout (`ui/app/(main)/layout.tsx`).

**Todo List:**
1. Create `ui/lib/model-store.ts` with `getSelectedModel` / `setSelectedModel` using `document.cookie`.
2. Create `ui/lib/context/ModelContext.tsx` (React context + provider + `useModelSelector` hook).
3. In the provider's `useEffect`, fetch `/api/ollama/models`, set `models`, resolve `selectedModel` (cookie → first model fallback).
4. Wrap the main layout in `<ModelProvider>` in `ui/app/(main)/layout.tsx`.
5. No i18n keys needed for the store itself.

**Relevant Context:**
- `ui/app/(main)/layout.tsx` — where to add the provider
- `ui/components/layout/LanguageSwitcher.tsx` — client-side cookie pattern (uses `setLocale` server action, but the model selector is purely client-side)
- `ui/app/actions/locale.ts` — existing cookie action pattern (for reference only; model uses `document.cookie` directly)

---

### Sub-task 5 — Model selector in Header

**Status:** `[x] done`

**Intent:** Add a compact model selector dropdown in the header, next to the "Connected" health badge, showing the provider name and the currently selected model. The pattern mirrors `LanguageSwitcher`.

**Expected Outcomes:**
- A new `ModelSelector` component appears in the header between `HealthBadge` and `LanguageSwitcher`.
- It shows a small CPU icon + the active model name in the trigger (truncated if needed).
- Clicking opens a dropdown listing all available non-embedding models.
- Selecting a model calls `setSelectedModel` from the context, updates the cookie, and the next LLM call picks it up.
- When the model list is loading (empty), the selector is disabled.
- Provider name is shown as a static label before the selector (e.g. "ollama ·").
- New i18n keys added to all 5 locale files and `npm run i18n:check` passes.

**Todo List:**
1. Create `ui/components/layout/ModelSelector.tsx` using `useModelSelector()` and the existing `Select` / `SelectTrigger` / `SelectContent` / `SelectItem` shadcn components.
2. In `ui/components/layout/Header.tsx`: import and render `<ModelSelector />` between `<HealthBadge />` and `<LanguageSwitcher />`.
3. Add i18n keys: `header.modelSelector` (aria-label), `header.modelSelectorTooltip`, `header.modelSelectorLoading` to all locale files (`en`, `fi`, `sv`, `no`, `da`).
4. Run `npm run i18n:check` and `npm run lint`.

**Relevant Context:**
- `ui/components/layout/LanguageSwitcher.tsx` — exact Select pattern to follow
- `ui/components/layout/Header.tsx` — insertion point
- `ui/messages/en.json` — existing `header.*` keys
- Sub-task 4 context (`useModelSelector` hook)

---

### Sub-task 6 — Update chat call sites to send selected model

**Status:** `[x] done`

**Intent:** Ensure every place in the UI that calls an LLM API route (`/api/chat`, `/api/chat/rag`) reads the selected model from the cookie/context and includes it in the request body.

**Expected Outcomes:**
- `ChatPage` and `RagChat` components read `selectedModel` from `useModelSelector()` and pass `model: selectedModel` in their fetch bodies.
- `POST /api/llm/test` (used on the System page) also sends `model: selectedModel`.
- The model displayed next to the chat input (currently read-only from `/api/system`) is removed or replaced by the live value from `useModelSelector()`.

**Todo List:**
1. In `ui/components/chat/ChatPage.tsx`: use `useModelSelector()`, pass `model` in the POST body to `/api/chat`, remove the old read-only provider/model display fetched from `/api/system` (or update it to show the live context value).
2. In `ui/components/chat/RagChat.tsx`: same — add `model` to the RAG request body.
3. In `ui/components/system/SystemPage.tsx` (LLM test button if present): pass `model` to `/api/llm/test`.
4. Run `npm run build`.

**Relevant Context:**
- `ui/components/chat/ChatPage.tsx` lines 18–59 — current model display
- `ui/components/chat/RagChat.tsx` lines 173–178 — current model display
- Sub-task 3 — server now accepts `model` in body

---

### Sub-task 7 — System page: refresh button + loaded models

**Status:** `[x] done`

**Intent:** Add a "Refresh models" button to the System page that re-fetches the model list from the Ollama server and updates the header selector. Display currently loaded models with VRAM size and `expires_at`. The LLM card is provider-agnostic — the same card renders for any provider, with the refresh button enabled only when the provider implements `ModelListingProvider`.

**Expected Outcomes:**
- The System page has a single "LLM" card (replacing the old `chatLlm` / `documentsLlm` pair).
- The card shows: provider name, base URL, configured default model, and (below a divider) a list of available models from the context with their `loaded` status, VRAM size (human-readable bytes → GB), and `expires_at` (formatted as local time).
- A "Refresh models" button re-calls `refresh()` from `useModelSelector()`. While refreshing, the button shows a spinner and is disabled.
- For providers that don't implement `ModelListingProvider` (WatsonX), the model list section shows "Model listing not available for this provider" — same card structure, different content.
- New i18n keys added in all 5 locale files.

**Todo List:**
1. Add `refresh()` and `modelDetails: ModelInfo[]` to `useModelSelector()` context (sub-task 4 extension).
2. In `ui/components/system/SystemPage.tsx`: replace the two `LLMCard` components with a single `LLMCard`.
3. Show loaded model rows with: name, `loaded` badge, `sizeVram` formatted (e.g. "3.2 GB"), `expiresAt` formatted as local datetime string.
4. Add "Refresh models" `<Button>` with loading spinner; calls `refresh()`.
5. When `modelDetails` is empty and provider supports listing: show "No models loaded" message.
6. When provider does not support listing: show `system.modelListingUnavailable` message.
7. Update `ui/app/api/system/route.ts` to return a single `llm` object instead of `features.chat` / `features.documents`. Include a `supportsModelListing: boolean` field (checked via `isModelListingProvider`).
8. Add i18n keys: `system.llm`, `system.refreshModels`, `system.loadedModels`, `system.noModelsLoaded`, `system.modelListingUnavailable`, `system.modelLoaded`, `system.modelUnloaded`, `system.expiresAt` in all 5 locale files.
9. Run `npm run i18n:check`, `npm run lint`, `npm run build`.

**Relevant Context:**
- `ui/components/system/SystemPage.tsx` — existing `LLMCard` sub-component
- `ui/app/api/system/route.ts` — response shape change from sub-task 1
- `ui/lib/llm/types.ts` — `ModelInfo`, `isModelListingProvider` (from sub-task 0)
- Sub-task 4 — `refresh()` and `modelDetails` on the context

---

## Implementation Notes

- **Cookie name:** `SELECTED_MODEL` (string value = model name, e.g. `"qwen2.5:3b"`).
- **Embedding filter rule:** exclude if `model.name.toLowerCase().includes("embed")` OR `model.details?.family?.toLowerCase().includes("embed")`. Applied inside `OllamaProvider.listModels()`.
- **Provider name display:** read from `LLM_PROVIDER` env var. Since it's server-only, expose it via `/api/system` response. The `ModelSelector` component fetches `/api/system` once on mount to get the provider name for the `<provider> · <model>` label.
- **Feature removal:** The `LLMFeature = "chat" | "documents"` type and all `CHAT_LLM_PROVIDER` / `DOCUMENTS_LLM_PROVIDER` env var docs in `README.md` should also be cleaned up in sub-task 1.
- **Extensibility pattern for future providers:** To add a new provider (e.g. OpenShift AI):
  1. Create `ui/lib/llm/openshift-ai.ts` implementing `LLMProvider` (and optionally `ModelListingProvider`).
  2. Register it in `ui/lib/llm/index.ts` switch.
  3. Add its config constants to `ui/lib/config.ts`.
  4. If it implements `ModelListingProvider`, model listing and the refresh button work automatically — no UI changes needed.
- **`supportsModelListing` flag:** `/api/system` returns this boolean (derived from `isModelListingProvider(getLLMProvider())`). The System page uses it to decide whether to show the refresh button and model list, or the "unavailable" message.
- **`expires_at` formatting:** Use `useFormatter()` from `next-intl` with `dateTime` style in the System page component. Do not use `toLocaleString()` directly.
- **i18n check** (`npm run i18n:check`) must pass after every sub-task that adds keys.
- **Build check** (`npm run build`) must pass after sub-tasks 1, 3, 6, 7.
