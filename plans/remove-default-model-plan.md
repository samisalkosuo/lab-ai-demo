# Plan: Remove Default Model Env Vars and System Card Model Row

## Overview

Two related changes:

1. **UI**: Remove the "Model" row from the LLM system card (`SystemPage.tsx`). The currently-active model is dynamic (user-selected via cookie or first in list) so showing a static server-side default as "Model" is misleading. The available models list already shows everything the user needs.

2. **Backend**: Remove `RHAI_DEFAULT_MODEL` and `OLLAMA_DEFAULT_MODEL` env vars. Since both Ollama and RHAI implement `ModelListingProvider`, the client already falls back to the first available model from the list when no cookie is set. A server-side hardcoded default is redundant. The fallback in `ModelContext.tsx` already has `names[0]` as the final fallback before `null`.

Providers that do **not** support model listing (watsonx, openai) still need their model configured via env var (`WATSONX_MODEL_ID`, `OPENAI_MODEL`) because there is no API to discover them — those are untouched.

---

## Sub-Task 1 — Remove "Model" row from the LLM system card UI

**Intent**: The system card currently shows a static "Model" row sourced from the server-side env var default. This is misleading since the active model is determined client-side (cookie → first in list). Remove just that row.

**Expected Outcomes**:
- The "Model" row no longer appears in the LLM card for any provider.
- Provider, Base URL, and Available Models sections are unaffected.
- The `model` field is still returned by `/api/system` (it is used as `defaultModel` in `ModelContext.tsx`) — do not remove it from the API response.
- i18n key `system.model` removed from all three locale files (`en.json`, `fi.json`, `sv.json`).

**Todo List**:
1. In `ui/components/system/SystemPage.tsx`, delete line 146: `<InfoRow label={t("model")} value={info.model} />`
2. Remove the `model` field from the `LLMInfo` interface (line 17) — it is only used for the removed row. Keep `model` in the API response (it is re-used as `defaultModel`).
3. Remove the `"model"` key from `ui/messages/en.json`, `ui/messages/fi.json`, `ui/messages/sv.json`.
4. Run `npm run i18n:check` from `ui/` and confirm it passes.

**Relevant Context**:
- `ui/components/system/SystemPage.tsx` line 146 — the `<InfoRow>` to remove
- `ui/components/system/SystemPage.tsx` line 16-20 — `LLMInfo` interface
- `ui/messages/en.json` line 393 — `"model": "Model"`
- `ui/app/api/system/route.ts` lines 44-54 — API response: keep `model`/`defaultModel` unchanged

**Status**: [ ] pending

---

## Sub-Task 2 — Remove OLLAMA_DEFAULT_MODEL and RHAI_DEFAULT_MODEL

**Intent**: Both Ollama and RHAI can list their available models. The client already falls back to `names[0]` (first model in list) when no cookie exists. A server-side default is therefore redundant. Remove both env vars and their hardcoded fallback strings.

**Expected Outcomes**:
- `OLLAMA_DEFAULT_MODEL` and `RHAI_DEFAULT_MODEL` are no longer exported from `ui/lib/config.ts`.
- `OllamaProvider` and `RhaiProvider` constructors no longer reference a default model constant — they still accept a `model` override in their config object for per-request overrides.
- When neither a config `model` nor an env var is provided, the providers default to `""` (empty string). The only callers that create providers without a model override are the server-side chat/stream routes, which always receive a `model` in the request body from the client (which has resolved the model from the cookie or the first-in-list fallback). The default is therefore never reached in normal operation.
- `getLLMConfig()` in `ui/lib/config.ts` still returns `ollamaModel` and `rhaiModel` fields but they become empty strings when not configured (these are used by `/api/system` to report the configured model — after this change they will show `""` / be omitted, which is acceptable since the system card Model row is removed in Sub-Task 1).
- `config.ini.sample`: remove the two `ENV_OLLAMA_DEFAULT_MODEL` lines and the `ENV_RHAI_DEFAULT_MODEL` line with brief comments explaining the change.
- Doc comment in `ui/lib/llm/ollama.ts` updated to remove mention of `OLLAMA_DEFAULT_MODEL`.
- Doc comment in `ui/lib/llm/rhai.ts` updated to remove mention of `RHAI_DEFAULT_MODEL`.

**Todo List**:
1. In `ui/lib/config.ts`:
   - Remove the `OLLAMA_DEFAULT_MODEL` export (lines 27).
   - Remove the `RHAI_DEFAULT_MODEL` export (line 38).
   - Update `getLLMConfig()`: replace `ollamaModel: OLLAMA_DEFAULT_MODEL` with `ollamaModel: ""` and `rhaiModel: RHAI_DEFAULT_MODEL` with `rhaiModel: ""`.
2. In `ui/lib/llm/ollama.ts`:
   - Remove the `OLLAMA_DEFAULT_MODEL` import.
   - Change `this.model = config?.model ?? OLLAMA_DEFAULT_MODEL` to `this.model = config?.model ?? ""`.
   - Update the file doc comment to remove mention of `OLLAMA_DEFAULT_MODEL`.
3. In `ui/lib/llm/rhai.ts`:
   - Remove the `RHAI_DEFAULT_MODEL` import.
   - Change `this.model = config?.model ?? RHAI_DEFAULT_MODEL` to `this.model = config?.model ?? ""`.
   - Update the file doc comment to remove mention of `RHAI_DEFAULT_MODEL`.
4. In `config.ini.sample`:
   - Remove `ENV_OLLAMA_DEFAULT_MODEL=qwen2.5:3b` (line 102 and line 120).
   - Remove `ENV_RHAI_DEFAULT_MODEL=mistral-small-3-2-24b-instruct-2506` (line 144).
5. Run `npm run build` from `ui/` to verify no type errors.

**Relevant Context**:
- `ui/lib/config.ts` lines 27, 38, 87, 93 — exports and usages
- `ui/lib/llm/ollama.ts` lines 5, 12, 29 — import and usage
- `ui/lib/llm/rhai.ts` lines 18, 25, 70 — doc comment, import and usage
- `config.ini.sample` lines 102, 120, 144 — sample config entries
- `ui/lib/context/ModelContext.tsx` lines 91-99 — client fallback logic (no changes needed here)

**Status**: [ ] pending

---

## Notes

- The `defaultModel` field in the `/api/system` JSON response is also used by `ModelContext.tsx` as step 2 in the fallback chain (cookie → serverDefault → first-in-list). After this change, `defaultModel` will always be `""` for Ollama and RHAI (since `ollamaModel`/`rhaiModel` become `""`). The code path `serverDefault && names.includes(serverDefault)` in `ModelContext.tsx` will simply evaluate to false and the chain will proceed to `names[0]` — which is exactly the desired behaviour.
- Watsonx and OpenAI are **not** affected. They don't support model listing and must keep their model configured via env var.
