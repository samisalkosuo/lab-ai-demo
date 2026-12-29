# RAG Chat Demo Plan

## Top-Level Overview

**Goal:** Chat with documents (single document and all documents of a type, narrowed by metadata filters), and make the RAG pipeline visible in the UI (citations, retrieved chunks, steps, grounding).

**Approach:**
- Ingestion API (Java, Db2): extend semantic search so it can be scoped by `document_id` and by typed metadata filters (server-side, against the `DOC_*` tables).
- Next.js backend: new RAG chat route that orchestrates search -> grounded prompt -> streamed LLM answer + sources. Reuses the `LLMProvider` abstraction (Ollama now, watsonx.ai soon).
- UI: one reusable chat component used by (a) the document detail Chat tab and (b) a closable chat side panel on the document list page whose scope follows the list page filter bar. The generic `/chat` page in the left nav (ChatGPT-style, no RAG) stays unchanged.

**Decisions made**
- Metadata filters are sent from the UI to the backend and applied server-side on the typed Db2 tables (scales beyond 1024 docs).
- DB metadata columns are fixed. Only the fields exposed in the UI may change, so the UI field list stays config-driven (`filterFields` in `ui/lib/documents/types.ts`).
- Full demo scope: streaming, citations, retrieved-chunks panel, grounding prompt, progress steps, follow-up question rewriting, settings (top-K).
- RAG orchestration lives in Next.js (not Java) so Ollama/watsonx.ai switching uses the existing provider factory `getLLMProvider("chat")`.

**Non-goals / known limits**
- Aggregate questions (counts, "oldest building") are not answerable via top-K retrieval. Show a hint in the UI.
- No chat history persistence, no auth, no tests framework exists in repo (none added unless requested).

**Observed facts the plan relies on**
- `DOCUMENT_CHUNKS` has `CONTENT`, `EMBEDDING` VECTOR(4096), `METADATA` JSON (category, filename). Documents currently have 1 chunk each.
- `Db2Store.semanticSearch(embedding, topK, category)` only filters by category. `SearchResource` embeds the query itself via `OllamaEmbeddingClient`.
- Typed tables `DOC_*` hold metadata columns (country, municipality, building_type ...) keyed by `DOCUMENT_ID`.
- UI list filters are client-side, case-insensitive "contains" on `typed_metadata[key]` (`DocumentList.tsx`).
- `OllamaProvider.chat` uses `stream: false`. `WatsonxProvider` is a placeholder (no IAM token exchange).
- `/api/chat` is plain chat with no retrieval. The `ChatPage.tsx` is plain chat. The doc detail Chat tab is disabled.

---

## Sub-Task 1 — Scoped semantic search in the ingestion API

**Intent:** Allow vector search to be limited to one document or to documents matching typed metadata filters, so both chat modes can use it.

**Expected Outcomes**
- `POST /search/semantic` accepts optional `document_id`, optional `filters` (map of column key -> value) and optional `text` (free-text scope filter) in addition to `query`, `top_k`, `category`.
- Filters apply server-side with case-insensitive "contains" semantics matching the UI list filters.
- `text` matches case-insensitively (contains) against title, summary and filename, same as the UI list. It narrows the document set; it is separate from `query`, which is embedded for similarity.
- Only whitelisted filter keys per category are accepted (no SQL injection); unknown keys return 400.
- Results still return `SearchResultItem` with score, content, metadata; also usable to enrich with title/typed metadata (see sub-task 2).

**Todo List**
1. Extend `SemanticSearchRequest` with `document_id`, `filters` and `text`.
2. Add a per-category whitelist mapping JSON key -> typed table + column (reuse the table/column knowledge in `Db2Store.fetchTypedMetadataForCategory`).
3. Extend `Db2Store.semanticSearch` (and `semanticSearchJavaFallback`) to add `DOCUMENT_ID = ?` and a `DOCUMENT_ID IN (SELECT DOCUMENT_ID FROM DOC_x WHERE UPPER(col) LIKE ? ...)` sub-select using prepared-statement parameters.
4. Pass the new fields through `SearchResource.semanticSearch`; validate and return 400 on bad keys or when filters are given without category.
5. Include title and a few typed metadata fields in the search result (or provide a lookup) so citations can be displayed without extra calls.
6. Update `ingestion-openliberty/README.md` endpoint docs.

**Relevant Context**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java` (`semanticSearch` ~L919, `semanticSearchJavaFallback`, `fetchTypedMetadataForCategory` ~L666, `mapSearchRow`)
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/SearchResource.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/SemanticSearchRequest.java`, `SearchResultItem.java`
- Date-typed numeric columns (e.g. `CONSTRUCTION_YEAR`) need CAST to VARCHAR for contains matching.

**Status:** [x] done — Maven build passes.

**Resolved notes:**
- `DOC_TRAFFIC_INCIDENT` filename column is `DOCUMENT_NAME` (confirmed in `SchemaInit.java`), consistent with all other typed tables.
- The open plan note about the `traffic_incident` filename column is resolved: use `DOCUMENT_NAME`.

**Final request shape for `POST /search/semantic`:**
```json
{
  "query": "text to embed",
  "top_k": 5,
  "category": "building_inspection",
  "document_id": "<uuid>",
  "filters": { "municipality": "Ranua", "building_type": "Residential" },
  "text": "crack"
}
```
All new fields are optional. `document_id` works without `category`. `filters` and `text` require `category` (HTTP 400 otherwise). `text` is a scope filter matching title, summary and filename (contains, case-insensitive) on the typed table, same as the UI list; it is not the similarity query.

**Final response shape per item:**
```json
{
  "chunk_id": "...", "document_id": "...", "score": 0.12,
  "content": "...", "metadata": { "category": "...", "filename": "..." },
  "title": "Industrial - Kruunupyy - 2024-12-23",
  "typed_metadata": { "title": "...", "summary": "...", "municipality": "Kruunupyy", ... }
}
```
`title` and `typed_metadata` are populated only when `category` is set.

**Whitelisted filter keys per category** (server-enforced; UI `filterFields` must be a subset):
| Category | Keys |
|---|---|
| `building_inspection` | `inspection_date`, `country`, `municipality`, `address`, `inspector_name`, `building_type`, `construction_year`*, `number_of_floors`*, `primary_materials` |
| `doctor_visit` | `visit_date`, `location`, `patient_gender`, `severity_level`, `patient_age`* |
| `project_update` | `report_date`, `project_title`, `company_name`, `reporting_period`, `quarter`, `project_manager` |
| `social_services_visit` | `visit_date`, `location`, `address`, `visit_type`, `client_name`, `case_severity` |
| `traffic_incident` | `incident_date`, `location`, `municipality`, `incident_type`, `reporting_officer`, `weather_conditions`, `road_conditions` |

\* Numeric — CAST to VARCHAR for LIKE matching.

**Files changed:**
- `model/SemanticSearchRequest.java` — added `document_id`, `filters`, `text`
- `model/SearchResultItem.java` — added `title`, `typed_metadata`; backward-compat 5-arg constructor
- `db/Db2Store.java` — `FILTER_WHITELIST` constant, `filterWhitelistFor()`, `buildFilterSubSelect()`, `bindFilterParams()`, extended `semanticSearch` (6-arg overload + backward-compat 3-arg), `semanticSearchJavaFallback` (6-arg), `enrichWithTypedMetadata()`
- `resource/SearchResource.java` — validates filters (400 on bad keys, 400 if category missing), passes new fields to `db2Store.semanticSearch`
- `ingestion-openliberty/README.md` — updated endpoint table, added scoped search examples, added filter whitelist section

---

## Sub-Task 2 — LLM provider streaming (Ollama + watsonx.ai)

**Intent:** Stream tokens to the UI and make the watsonx.ai switch work.

**Expected Outcomes**
- `LLMProvider` has a streaming chat method (async iterable of text chunks); existing `chat()` unchanged.
- `OllamaProvider` streams from `/api/chat` with `stream: true` (NDJSON).
- `WatsonxProvider` does IAM token exchange (cached until expiry) and uses the chat/stream endpoint. Provider selection still via `CHAT_LLM_PROVIDER`/`LLM_PROVIDER`.
- `/api/system` still reports provider/model for the chat feature.

**Todo List**
1. Add `chatStream` to `ui/lib/llm/types.ts`.
2. Implement it in `ollama.ts` (parse NDJSON lines).
3. Implement IAM token exchange + non-placeholder chat and stream in `watsonx.ts` (confirm exact endpoint, API version and model id with the user when implementing; remove the TODO/placeholder prompt formatting if the chat endpoint is used).
4. Implement a fallback for `openai.ts` (non-streaming wrapper yielding one chunk) if it does not stream.
5. Document needed `WATSONX_*` env vars in `ui/README.md` and `config.ini` comments.

**Relevant Context**
- `ui/lib/llm/types.ts`, `ollama.ts`, `watsonx.ts`, `openai.ts`, `index.ts`, `ui/lib/config.ts`
- `config.ini` UI section (`ENV_LLM_PROVIDER`, `ENV_OLLAMA_*`)
- Open item: watsonx.ai API details (region URL, model id) — needed from user.

**Status:** [x] done — npm run build passes; live smoke test passed (IAM exchange + chat + chatStream).

**Notes for sub-task 3:**

**chatStream signature:**
```typescript
chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string>
```
Each `string` yielded is a raw text chunk (token or word fragment). Callers should concatenate
chunks as they arrive. Import from `ui/lib/llm/index.ts` (re-exports all types).

**Provider selection:** unchanged — `getLLMProvider("chat")` reads `CHAT_LLM_PROVIDER` → `LLM_PROVIDER`.
For the RAG route use `getLLMProvider("chat")` or consider a new feature name `"rag"` if independent config is needed.

**Watsonx.ai quirks found:**
- Endpoint: `POST /ml/v1/text/chat?version=2024-05-31` and `/ml/v1/text/chat_stream?version=2024-05-31`
  with `{ model_id, project_id, messages, max_tokens, temperature }` in the body.
  The response is OpenAI-compatible (`choices[0].message.content` / `choices[0].delta.content`).
- IAM token is obtained from `https://iam.cloud.ibm.com/identity/token` and cached with a 60 s
  safety margin. Token expires in 3600 s. The cache lives on `WatsonxProvider._tokenCache` (static,
  module-scoped — survives across requests within the same Next.js worker process).
- `messages` format: system role uses `content: string`; user/assistant use
  `content: [{ type: "text", text: "..." }]`. Do NOT pass plain string to user/assistant.
- **Model IDs must include the provider namespace**, e.g. `mistralai/mistral-small-3-1-24b-instruct-2503`.
  The short form `mistral-large-instruct-2411` returns 404.
- In region `eu-de`, `mistral-large-instruct-2411` is **not available**. Available Mistral models
  (as of 2025): `mistralai/mistral-medium-2505`, `mistralai/mistral-small-3-1-24b-instruct-2503`.
  `config.local.ini` has been updated to `mistralai/mistral-small-3-1-24b-instruct-2503`.
- For Mistral models the system prompt must be the first message as `{ role: "system", content: "..." }`;
  the `toWatsonxMessages()` helper in `watsonx.ts` already handles this correctly.

**Files changed:**
- `ui/lib/llm/types.ts` — added `chatStream` to `LLMProvider` interface
- `ui/lib/llm/ollama.ts` — implemented `chatStream` (NDJSON stream: true)
- `ui/lib/llm/watsonx.ts` — replaced placeholder with IAM token cache + chat() + chatStream() (SSE)
- `ui/lib/llm/openai.ts` — implemented `chatStream` (SSE stream: true, same OpenAI format)
- `config.ini` — added commented watsonx.ai env var defaults with note about config.local.ini
- `ui/README.md` — documented config.local.ini mechanism, watsonx.ai auth details, chatStream behaviour

---

## Sub-Task 3 — RAG chat route (Next.js backend)

**Intent:** One endpoint that performs the full RAG pipeline and streams events to the UI.

**Expected Outcomes**
- `POST /api/chat/rag` with body: `messages`, `scope` (`{ documentId }` or `{ category, filters, text }`), `top_k`.
- Streams server events (SSE or NDJSON): `step` (rewriting / searching / generating), `sources` (retrieved chunks with doc id, title, score, metadata, snippet), `token` (answer chunks), `done`, `error`.
- Single-document scope: retrieve from that document only (and include full content when it fits). All-docs scope: top-K across filtered documents.
- Follow-up rewriting: when history exists, an LLM call produces a standalone search query (skipped for the first question).
- Grounded system prompt: answer only from the numbered context, cite as [1], [2], say clearly when the answer is not in the documents; replies in the user's language.
- Context budget guard (truncate chunk text to a limit suitable for small models like qwen2.5:3b).
- Existing `/api/chat` remains unchanged.

**Todo List**
1. Extend `ui/lib/ingestion/client.ts` `semanticSearch` request type with `document_id` and `filters`.
2. Create prompt-building helpers (rewrite prompt, grounded answer prompt, context formatting with numbering) under `ui/lib/rag/`.
3. Create `ui/app/api/chat/rag/route.ts` orchestrating rewrite -> search -> prompt -> `chatStream` -> events.
4. Define shared event/source types (in `ui/lib/rag/types.ts`) used by route and UI.
5. Error handling for embedding service / DB / LLM failures surfaced as `error` events.

**Relevant Context**
- `ui/app/api/chat/route.ts` (existing pattern), `ui/app/api/documents/route.ts` (BFF proxy pattern)
- `ui/lib/ingestion/client.ts`, `ui/lib/llm/index.ts`
- `ui/lib/documents/types.ts` (`DOCUMENT_TYPES`, `storedCategory`)

**Status:** [x] done — verified live end to end against the rebuilt ingestion + UI containers (watsonx.ai `mistralai/mistral-small-3-1-24b-instruct-2503`, and earlier Ollama `qwen2.5:3b`): filtered all-docs, follow-up rewrite, out-of-scope ("could not find"), single-document, free-text scope, empty result set, and 400 on a bad body.

**Live-test findings (fixed during verification):**
- `SemanticSearchRequest` used Jackson `@JsonProperty`, but the JAX-RS provider is JSON-B, so `document_id` and `top_k` were silently ignored (single-document scope returned other documents). Switched to `@JsonbProperty`. Note: other request records still using `@JsonProperty` for `top_k` (`KeywordSearchRequest`, `HybridSearchRequest`) have the same latent problem; not touched.
- Each document is a single ~3 000 character chunk. The initial 1 500 char chunk limit cut off later sections (e.g. "Fire Safety") and the model answered "not found". Limits raised to `CHUNK_CHAR_LIMIT=4000`, `TOTAL_CONTEXT_CHAR_LIMIT=20000` in `ui/lib/rag/prompts.ts`. The `snippet` in `sources` is therefore the full chunk (up to the DB content), so the UI should truncate for display.
- Known gaps to handle in the UI: (1) a request the ingestion API rejects (e.g. an unknown filter key) is returned as an `error` event with a generic "Semantic search failed: 400" inside a 200 NDJSON response; show it as an error. (2) Zero search results still produce a "could not find" answer with an empty sources list; show "no matching documents" in the UI. (3) `done.model` comes from config, not from the provider response.
- Running stack: containers are managed with `python aidemo.py start|stop <name>`. `aidemo.py build` is broken (`REPO_ROOT` points one directory too high; pre-existing), so images were built with `podman build -t <image> <dir>`. The UI container is currently configured for watsonx.ai through `ENV_LLM_PROVIDER=watsonx` in the git-ignored `config.local.ini`.

**Notes for sub-tasks 4–6:**

### Final request shape for `POST /api/chat/rag`
```json
{
  "messages": [
    { "role": "user", "content": "What building type is most common in Ranua?" }
  ],
  "scope": {
    "category": "building_inspection",
    "filters": { "municipality": "Ranua" },
    "text": ""
  },
  "top_k": 5
}
```
Single-document variant:
```json
{
  "messages": [{ "role": "user", "content": "Any cracks found?" }],
  "scope": { "documentId": "550e8400-e29b-41d4-a716-446655440000", "category": "building_inspection" },
  "top_k": 5
}
```
`top_k` is optional (default 5, clamped 1–15). `scope.category` is optional for single-document scope but should be supplied when known so the server enriches results with `title` and `typed_metadata`.

### Final NDJSON event stream (one JSON object per line)
Events arrive in this order:

```jsonl
{"event":"step","step":"rewriting","detail":"Rewriting follow-up question…"}
{"event":"step","step":"searching","detail":"Searching across documents…"}
{"event":"sources","sources":[{"chunk_id":"…","document_id":"…","title":"Industrial - Kruunupyy - 2024-12-23","score":0.12,"snippet":"…full chunk text, up to ~4000 chars…","typed_metadata":{"municipality":"Kruunupyy","building_type":"Industrial","inspection_date":"2024-12-23"},"category":"building_inspection","slug":"building-inspection"}]}
{"event":"step","step":"generating","detail":"Generating answer…"}
{"event":"token","token":"Based"}
{"event":"token","token":" on"}
{"event":"token","token":" [1]…"}
{"event":"done","model":"mistralai/mistral-small-3-1-24b-instruct-2503","provider":"watsonx","scope":{"category":"building_inspection","filters":{"municipality":"Ranua"}}}
```

On error (search failure, LLM failure):
```jsonl
{"event":"error","message":"Search failed: …","status":502}
```

### Type imports for sub-task 4
```typescript
import type {
  RagChatRequest, RagScope, RagSource,
  StepEvent, SourcesEvent, TokenEvent, DoneEvent, ErrorEvent, RagStreamEvent,
  isSingleDocumentScope,
  encodeEvent,
} from "@/lib/rag/types";
```

### Reading the stream (UI pattern)
```typescript
const res = await fetch("/api/chat/rag", { method: "POST", body: JSON.stringify(req), headers: { "Content-Type": "application/json" } });
const reader = res.body!.getReader();
const decoder = new TextDecoder();
let buf = "";
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  const lines = buf.split("\n");
  buf = lines.pop()!;           // keep incomplete line
  for (const line of lines) {
    if (!line.trim()) continue;
    const evt: RagStreamEvent = JSON.parse(line);
    // dispatch on evt.event: "step" | "sources" | "token" | "done" | "error"
  }
}
```

### Scope → UI link
`sources[i].slug` + `sources[i].document_id` → `/documents/{slug}/{document_id}`.
`sources[i].category` is the stored Db2 value (e.g. `building_inspection`).
`sources[i].slug` is the URL-safe form (e.g. `building-inspection`).

### Files created / changed in sub-task 3
- `ui/lib/rag/types.ts` — `RagChatRequest`, `RagScope`, `RagSource`, all event types, `encodeEvent`, `isSingleDocumentScope`
- `ui/lib/rag/prompts.ts` — `buildRewriteMessages`, `formatContext`, `buildGroundedMessages`, budget constants
- `ui/app/api/chat/rag/route.ts` — `POST /api/chat/rag` handler (rewrite → search → prompt → chatStream → NDJSON events)
- `ui/lib/ingestion/client.ts` — `SemanticSearchRequest` extended with `document_id`, `filters`, `text`
- `ui/lib/documents/types.ts` — `SearchResultItem` extended with `chunk_id?`, `title?`, `typed_metadata?`

---

## Sub-Task 4 — Reusable RAG chat UI component

**Intent:** One chat component that makes RAG visible, used in both places.

**Expected Outcomes**
- Streaming messages with progress steps ("Rewriting query -> Searching N docs -> Generating").
- Per-answer citations: source chips linking to `/documents/{slug}/{id}` showing title and key metadata.
- Expandable "Retrieved context" panel per answer showing chunks with similarity scores.
- Scope badge (e.g. "Building Inspections - Municipality: Ranua" or "This document").
- Settings popover: top-K, show model/provider (from `/api/system`), clear conversation.
- Hint about aggregate-question limitation; stop/cancel generation; error display.

**Todo List**
1. Create `ui/components/chat/RagChat.tsx` taking `scope` props, consuming the stream from `/api/chat/rag`.
2. Create sub-components: message bubble with markdown-safe rendering, `SourceChips`, `RetrievedContextPanel`, `StepIndicator`, `ScopeBadge`.
3. Reuse existing shadcn/ui components and styling from `ChatPage.tsx`; keep model-info fetch from `/api/system`.
4. Add suggested example questions per document type (config-driven, in `DOCUMENT_TYPES` or a sibling config).

**Relevant Context**
- `ui/components/chat/ChatPage.tsx`, `ui/components/ui/*`, `ui/lib/documents/types.ts`

**Status:** [x] done — `npx tsc --noEmit` and `npm run build` pass; lint unchanged (16 problems: 6 errors, 10 warnings, none in new files). Verified in a real browser (Edge via playwright-core, throwaway page since removed) against the rebuilt UI container + watsonx.ai: empty state with suggestion chips, scope badge, model info, step indicator, streamed answer with `[n]` badges, source chips, expandable retrieved context with relevance %, follow-up (rewriting step), Stop, input disabled while streaming, Clear conversation, and (with a mocked stream) `error` event display and "No matching documents" for empty sources. Not wired into any page yet.

**Notes for sub-tasks 5 and 6:**

### Files
- `ui/components/chat/RagChat.tsx` — `RagChat` view (also re-exports `useRagChat`, `RagChatController`, `RagChatMessage`)
- `ui/components/chat/rag/useRagChat.ts` — conversation state + NDJSON streaming + abort
- `ui/components/chat/rag/RagMarkdown.tsx` — safe renderer (no `dangerouslySetInnerHTML`, no new dependency); `[1]`, `[1, 2]` become badges linking to `/documents/{slug}/{id}` (new tab)
- `ui/components/chat/rag/SourcesPanel.tsx` — `SourceChips`, `RetrievedContextPanel`, `keyMetadata()` (first 2–3 short scalar `typed_metadata` values, generic), `relevancePercent()`
- `ui/components/chat/rag/Indicators.tsx` — `ScopeBadge`, `StepIndicator`
- `ui/lib/documents/types.ts` — `DocumentTypeConfig.suggestedQuestions?` and `singleDocumentQuestions?` added and filled for all 5 types

### Props
```tsx
interface RagChatProps {
  scope: RagScope;            // { documentId, category? } | { category, filters?, text? }
  scopeLabel: string;         // text for the scope badge; parent builds it
  documentTypeSlug?: string;  // e.g. "building-inspection" -> picks suggested questions from DOCUMENT_TYPES
  suggestedQuestions?: string[]; // overrides config-driven chips
  chat?: RagChatController;   // optional externally owned state (see below)
  className?: string;         // root is `flex h-full min-h-0 flex-col`; parent must give it a bounded height
}
```
Hook: `const chat = useRagChat()` returns `{ messages, isStreaming, topK, setTopK, modelInfo, send(question, scope, scopeLabel), stop(), clear() }`.

### Sub-task 5 (single document tab)
```tsx
<RagChat
  scope={{ documentId: doc.document_id, category: config.storedCategory }}
  scopeLabel="This document"
  documentTypeSlug={config.slug}
  className="h-[600px]"   // or any bounded height
/>
```
Uncontrolled use (no `chat` prop) is enough here. Always pass `category` so sources get title/metadata. Single-document scope uses `singleDocumentQuestions` and hides the aggregate-question hint. Check whether the Tabs component unmounts inactive content in `DocumentDetail.tsx`; if so the conversation is lost on tab switch, and you should call `useRagChat()` in `DocumentDetail` and pass `chat={chat}`.

### Sub-task 6 (list-page side panel) — preserving state
Call `useRagChat()` in the component that stays mounted while the panel opens/closes (the list page client component that owns the filter state), and pass `chat={chat}` to `<RagChat>`. Closing the panel unmounts only the view; messages, top-K and the in-flight request stay in the hook (the hook aborts only when its own owner unmounts). If the panel is closed during a stream, the answer keeps streaming into state. Derive scope each render:
```tsx
const scope: RagScope = {
  category: config.storedCategory,
  filters: nonEmptyFilterFields,   // Record<string,string>; omit empty values
  text: filter.text || undefined,
};
const scopeLabel = [config.label, ...fieldParts, text && `text: ${text}`].filter(Boolean).join(" · ");
```
`scope` and `scopeLabel` are read at `send()` time, so changing filters mid-conversation affects the next question only; each answer shows the `scopeLabel` it used (small footer line). No remount needed when scope changes.

### Surprising / worth knowing
- Relevance: API `score` is a cosine **distance** (lower = more similar). UI shows `relevance % = clamp(1 - distance)`, with raw distance as tooltip and small text. Observed values are low (e.g. 39–42% for good hits), so the percentage is relative, not an absolute quality measure.
- The comment in `ui/lib/rag/types.ts` (`RagSource.score`) says "higher is more similar"; that is wrong for the real data (not changed, outside scope).
- History sent to the server skips answers with `status: "error"` or empty content. A stopped answer keeps its partial text and is sent as history.
- `modelInfo` starts from `/api/system` (`features.chat`) and is replaced by the `done` event's model/provider.
- The `RagChat` header has no page title: only scope badge, model line and a settings toggle (Top-K slider 1–15, Clear conversation). The aggregate-question hint is shown under the input for all-documents scope only.
- Citation chips/badges open in a new tab so the conversation is not lost.
- `ui/.next` can fail with EPERM on `npm run build` when OneDrive locks files; just rerun.

---

## Sub-Task 5 — Single-document chat (document detail Chat tab)

**Intent:** Enable the greyed Chat tab for one document.

**Expected Outcomes**
- Chat tab is active, no "Soon" badge, and renders `RagChat` with scope = this document.
- Citations point to this document's chunks; retrieved-context panel shows the chunk(s) used.

**Todo List**
1. Update `DocumentDetail.tsx` to enable the tab and mount `RagChat` with `documentId` and category.
2. Add document-specific suggested questions.

**Relevant Context**
- `ui/components/documents/DocumentDetail.tsx`, `ui/app/documents/[type]/[id]/page.tsx`

**Status:** [x] done — `npx tsc --noEmit`, `npm run build`, and lint all pass (16 problems: 6 errors, 10 warnings, none in changed files). Verified in browser (Edge via playwright-core) against the rebuilt UI container + watsonx.ai `mistralai/mistral-small-3-1-24b-instruct-2503`: Chat tab enabled (no "Soon" badge), scope badge "This document", model info, all 4 `singleDocumentQuestions` suggestion chips, streaming with step indicator, streamed answer with inline `[1]` citation badge, source chip `Residential - Ranua - 2025-06-09 · Finland`, expandable "Retrieved context (1)" panel, input re-enabled after streaming, and conversation fully preserved after switching to Content tab and back.

**Files changed:**
- `ui/components/documents/DocumentDetail.tsx` — added `useRagChat` + `RagChat` imports; hoisted `const chat = useRagChat()` above chunk state; replaced disabled Chat tab trigger (removed "Soon" badge and `disabled` prop); replaced placeholder `TabsContent` with a `h-[65vh]` wrapper containing `<RagChat chat={chat} scope={{ documentId, category }} scopeLabel="This document" documentTypeSlug={config.slug} />`.

**Decisions / findings:**
- `@base-ui/react/tabs` `TabsPanel` default is `keepMounted=false`, so inactive panels unmount. The conversation state is preserved by hoisting `useRagChat()` into `DocumentDetail` (which stays mounted for the document's lifetime) and passing `chat={chat}` to `<RagChat>`.
- `TabsContent` spreads all props through to `TabsPrimitive.Panel`, so `keepMounted` could alternatively be passed directly — but the hoisted-hook approach is cleaner and consistent with sub-task 6.
- Bounded height: `h-[65vh]` wrapper div inside `TabsContent`. `RagChat` root is `flex h-full min-h-0 flex-col`, so scroll area expands to fill available height and the input is always visible.
- `category: config.storedCategory` is always passed in scope so the server enriches sources with `title` and `typed_metadata`.
- Single-document scope: source chips point back to this document; there is only 1 source chip (the single chunk). The aggregate-question hint is correctly hidden (single-document scope detected via `isSingleDocumentScope`).

**Notes for sub-task 6:**

### Layout changes needed in DocumentList
`DocumentList.tsx` currently owns filter state (`filter`, `setFilter`) locally. Sub-task 6 needs to:
1. Lift filter state one level up (to the page's client component, or keep in `DocumentList` if the chat panel is a sibling rendered by the same component).
2. Add a Chat toggle button and a collapsible right panel hosting `<RagChat chat={chat} scope={…} scopeLabel={…} />` where `chat = useRagChat()` is hoisted into the component that owns filter state.

### Scope derivation for sub-task 6
```typescript
const nonEmptyFilters = Object.fromEntries(
  Object.entries(filter.fields ?? {}).filter(([, v]) => v.trim() !== "")
);
const scope: RagScope = {
  category: config.storedCategory,
  ...(Object.keys(nonEmptyFilters).length > 0 ? { filters: nonEmptyFilters } : {}),
  ...(filter.text?.trim() ? { text: filter.text.trim() } : {}),
};
const filterParts = config.filterFields
  .filter(f => nonEmptyFilters[f.key])
  .map(f => `${f.label}: ${nonEmptyFilters[f.key]}`);
const scopeLabel = [config.label, ...filterParts, filter.text?.trim() && `text: ${filter.text.trim()}`]
  .filter(Boolean).join(" · ");
```

### State ownership pattern for sub-task 6
`useRagChat()` must be called in the same component that owns the `filter` state (so it stays mounted when the panel opens/closes). Pass `chat={chat}` to `<RagChat>`. Do NOT hoist `useRagChat()` into a server component or into a component that remounts on route change — it should live in `DocumentList` (client component) or a new client wrapper.

### Filter key contract
`DOCUMENT_TYPES[n].filterFields[].key` values must remain a subset of the server-enforced whitelist in `Db2Store.FILTER_WHITELIST` (sub-task 1). Adding a new filter field to the UI requires only a config change in `filterFields`; no backend change needed as long as the key is already whitelisted.

---

## Sub-Task 6 — All-documents chat side panel on the document list page

**Intent:** Chat across all documents of the current type, narrowed by the list page's own filter bar (metadata field filters AND free-text search). The generic `/chat` page (ChatGPT-style, no RAG) is NOT changed.

**Expected Outcomes**
- The document list page (`/documents/[type]`) has a "Chat" toggle button; a chat side panel opens on the right and can be closed again. Default state is closed.
- When open, the document grid narrows (side-by-side layout); the filter bar stays visible and fully usable, so the user can change scope while chatting.
- The chat scope is always the current filter bar state: category + metadata field filters + free-text search, sent as `scope.filters` and `scope.text` to `/api/chat/rag`. The panel shows a scope badge (e.g. "Building Inspections - Municipality: Ranua - text: fire") and updates it when the filter bar changes; the conversation is kept when scope changes, and each answer records the scope it used.
- Free-text semantics match the list page: case-insensitive "contains" over title, summary and filename. The same matching is done server-side (sub-task 1) so the document set in chat equals the set shown in the grid.
- Free-text is a scope filter only. It is not the RAG question; the question comes from the chat input.
- Filter keys come from `DOCUMENT_TYPES[].filterFields` (config-driven; adding/removing UI fields needs only a config change, constrained to server-whitelisted columns).
- Closing the panel does not lose the conversation (state held in the list page while mounted).

**Todo List**
1. Lift the filter state so `DocumentList` (grid) and the chat panel share it; derive the chat scope from `config.storedCategory` + non-empty `filter.fields` + `filter.text`.
2. Add a Chat toggle button (near Stats / filter bar) and a collapsible right-side panel hosting `RagChat` (from sub-task 4), default closed.
3. Adjust the page layout so the grid and panel sit side by side (panel fixed width, grid reflows); on narrow screens the panel overlays.
4. Show scope badge and matching document count in the panel header.
5. Ensure filter key sets in `filterFields` are a subset of the server whitelist from sub-task 1 (note this contract in README).
6. Leave `ui/app/chat/page.tsx`, `ChatPage.tsx` and `/api/chat` untouched (generic chat).

**Relevant Context**
- `ui/app/documents/[type]/page.tsx` (server page with header and Stats button), `ui/components/documents/DocumentList.tsx` (owns filter state, `applyFilters` text logic at top of file), `FilterBar.tsx`, `ui/lib/documents/types.ts`
- Layout/sidebar: `ui/app/layout.tsx`, `ui/components/layout/AppSidebar.tsx`

**Status:** [x] done — `npx tsc --noEmit`, `npm run build`, and lint all pass (16 problems: 6 errors, 10 warnings, none in new files). Verified in browser (Edge via playwright-core) against the rebuilt UI container + watsonx.ai `mistralai/mistral-small-3-1-24b-instruct-2503`: panel closed by default with grid at full width; Chat toggle opens a right-side panel (grid narrows, filter bar stays above); scope badge and doc count update live as filters change; Ranua filter → "Building Inspections · Municipality: Ranua · 2 docs" in header and ScopeBadge, sources are Ranua-only with [1][2] citation badges; conversation preserved after close+reopen; zero-match filter shows "No documents match the current filters" + "Adjust the filters above" in the panel with sending disabled; Traffic Incidents and Doctor Visits pages both work correctly with their own suggestion chips and filter fields.

**Files changed:**
- `ui/components/documents/DocumentList.tsx` — lifted filter state to controlled props (`filter?`, `onFilterChange?`, `onFilteredCountChange?`); exported `DEFAULT_FILTER`; uncontrolled (no props) still works as before.
- `ui/components/documents/DocumentsWithChat.tsx` — new client wrapper owning panel open/closed state, `FilterState`, `useRagChat()`, scope + scopeLabel derivation, page header with Stats + Chat toggle buttons, side-by-side grid+panel layout, zero-match guard.
- `ui/app/documents/[type]/page.tsx` — now renders `<DocumentsWithChat config={config} />`; `notFound()` and `generateStaticParams` unchanged.

**Decisions / findings:**
- `onFilteredCountChange` uses optional chaining (`?.()`) so the lint rule about setState-in-effect does not apply.
- Filter key contract verified: all 5 document types' `filterFields[].key` values are subsets of `Db2Store.FILTER_WHITELIST`. No backend change needed.
- Scope derived each render; read at `send()` time so filter changes mid-conversation affect only the next question.
- Panel overlays on narrow screens (grid hidden via `hidden md:block`); side-by-side on md+.
- `useRagChat()` hoisted into `DocumentsWithChat` (not `DocumentList`) so the hook outlives panel open/close cycles.

---

## Sub-Task 7 — Verification and docs

**Intent:** Confirm the demo works end to end with watsonx.ai stack, clean build/lint validation, and comprehensive documentation.

**Expected Outcomes**
- Full clean validation passes: Maven build for ingestion, UI `npx tsc --noEmit`, `npm run build`, and ESLint (baseline 16 pre-existing problems, 0 in new/changed files).
- Rebuilt ingestion and UI containers via `aidemo.py` running watsonx.ai provider (`mistralai/mistral-small-3-1-24b-instruct-2503`).
- Verified all end-to-end scenarios (a)-(i) against the live running stack:
  1. (a) Single-document question on the detail Chat tab — scoped to that document, cited with `[1]`.
  2. (b) All-documents question on list page side panel without filters — retrieved across documents, citations `[1]`-`[5]`.
  3. (c) Filtered all-docs question (Municipality: Ranua) — correctly narrowed scope to 2 Ranua documents, cited `[1]`, `[2]`.
  4. (d) Free-text scope filter (text: "crack") — narrowed candidates by title/summary/filename contains.
  5. (e) Follow-up question — triggered LLM query rewrite step (`rewriting: Rewriting follow-up question…`) and answered in context.
  6. (f) Out-of-scope question — grounded refusal ("I could not find information about that in the available documents.").
  7. (g) Finnish question — answered in Finnish and cited the correct Ranua reports, but the wording was not fully accurate (fire doors described as smoke detectors in one run, a non-existent word in another). Retrieval and citations were correct; the model's Finnish generation quality is the weak point.
  8. (h) Generic `/chat` page — confirmed independent plain chat (POST `/api/chat`) works unchanged.
  9. (i) Zero-match filter state — UI displays "No documents match the current filters" with sending disabled.
- Browser automation (Playwright driving Edge) confirmed UI responsiveness, progress indicators, inline citations, source chips, and expanded retrieved context drawer.
- Documentation updated: `ui/README.md` (RAG pipeline, event stream, scope contract, limitations, demo script), `ingestion-openliberty/README.md` (scoped search, filter whitelist), and root `README.md` (architecture diagram, service inventory).
- Corrected `RagSource.score` doc comment in `ui/lib/rag/types.ts` to cosine distance.
- Verified no secret leaks in tracked or untracked non-ignored files, and `config.local.ini` is git-ignored.

**Status:** [x] done

---
## Sub-Task 8 — Normal chat at 15 documents + "Analyze scope" overview mode

**Intent:** Top-K retrieval cannot answer "what are the main issues across these documents?". Add an opt-in overview mode that reads (nearly) all documents in the current scope, and raise the default for normal focused chat from 5 to 15 documents.

**Settings (all in the existing chat settings control, all-docs chat only; hidden on the single-document tab):**

| Setting | Values | Default |
|---|---|---|
| Top-K (normal chat) | 1–15 | **15** (was 5) |
| Analyze scope | Off / On / Auto | **Off** |
| Max documents | 1–100 | 50 |
| Detail | Summary / Full text / Auto | Auto |
| Full-text limit (Auto detail) | documents | 40 |

**Semantics**
- *Off*: normal focused chat (top-K most relevant documents).
- *On*: always analyze: read up to Max documents, the most relevant first. If the scope is larger than Max documents the answer is explicitly labelled as a sample.
- *Auto*: analyze only when the whole scope fits within Max documents (complete coverage). Otherwise fall back to normal focused chat. Needs the scope's document count (`filteredCount` from the list grid, passed as `analyze.scope_count`). Without a count, Auto behaves as Off.
- *Detail Auto*: counts the documents actually sent. Full text if count <= full-text limit, else summaries.
- *Why Off is the default*: precise questions about one document are better served by the 15 best full texts than by 45 summaries.

**Expected Outcomes**
- Ingestion semantic search cap raised from 50 to 100 (`SearchResource.java`), README updated.
- `RagChatRequest.analyze` (`mode`, `max_docs`, `detail`, `full_text_limit`, `scope_count`); route validates and clamps (max 100). Normal chat default top-K 15.
- Prompt budget is no longer a fixed 20 000 characters: normal chat budget raised to 60 000 characters so 15 full documents actually reach the model. Analyze mode has its own budget (about 300 000 characters, ~75k tokens) with a guard that drops full text -> summaries -> fewer documents, never overflowing the 131k context window.
- Analyze prompt: one compact entry per document (title, scalar metadata, summary or full text), a coverage line ("you see N of M documents"), asks for themes with approximate counts, and to say when the answer is based on a sample. Answer limit 2 500 tokens in analyze mode.
- New `reading` step ("Reading N documents (summaries|full text)…") and `analysis` info (`mode`, `read`, `total`, `sampled`) on the `sources` event, shown as a coverage note above the answer.
- Sources UI copes with up to 100 sources: the source chips sit behind a collapsed "Sources (N)" toggle (same style as "Retrieved context"), and the retrieved-context list is paged.
- Hint text under the input follows the effective mode.
- Time to first token measured with a large analyze prompt on watsonx.ai.
- Docs updated (`ui/README.md`, `ingestion-openliberty/README.md`, plan Outcome). Lint stays at the 16-problem baseline.

**Verified (live, watsonx.ai, 1024 building inspections):** focused default now returns 15 sources; `analyze` off/on/auto resolve as specified (auto with scope_count 2 analyzes with full text, auto with 1024 falls back to focused, on+max 30/100 labelled as a sample); bad `analyze.mode` returns 400. Time to first token / total: 100 summaries 5.4 s / 10.6 s; 100 full texts (about 63k tokens) 8.1 s / 33.7 s. Browser check (Playwright/Edge): settings, mode-dependent hint and coverage note ("Based on all 2 documents in scope") work. `tsc`, `npm run build` pass; lint stays at the 16-problem baseline.

**Finding:** raising top-K from 5 to 15 changed "Which buildings have cracks in concrete walls?" from "not found" (0 of 5 retrieved documents mention cracks) to correct answers (3 of 15 do).

**Status:** [x] done

---



## Outcome

All 8 sub-tasks of the RAG Chat plan are complete.

### Architecture Summary
- **Ingestion Service (OpenLiberty, Java 21, Db2)**: Implemented scoped semantic search in `POST /search/semantic` supporting `document_id`, whitelisted typed metadata `filters`, and free-text scope `text`, returning enriched items with `title` and `typed_metadata` using native Db2 `VECTOR_DISTANCE`.
- **LLM Streaming & Multi-Provider (watsonx.ai, Ollama, OpenAI)**: Implemented `chatStream` across all providers. WatsonxProvider handles IAM token exchange with caching and streams via SSE.
- **RAG BFF Route (`/api/chat/rag`)**: Orchestrates follow-up query rewriting, scoped Db2 vector search, grounded prompt construction with strict anti-hallucination guards, and NDJSON streaming (`step`, `sources`, `token`, `done`, `error`).
- **Reusable RAG Chat Component (`RagChat`)**: Provides streaming answers, progress step indicators, inline `[n]` citation badges linking to documents, source chips, expandable retrieved context with relevance percentage and cosine distance, settings (top-K slider, clear history), and error recovery.
- **Single-Document Chat (`/documents/[type]/[id]`)**: Interactive Chat tab enabled on the document detail page with hoisted conversation state and tailored suggested questions.
- **All-Documents List Chat Side Panel (`/documents/[type]`)**: Side-by-side collapsible side panel whose retrieval scope dynamically tracks the list page filter bar (metadata fields + search text), preserving conversation history across filter adjustments and panel open/close cycles.
- **Generic Chat (`/chat`)**: Kept clean and independent as a general-purpose chat interface.

### Known Limitations
- **Aggregate queries**: High-level aggregations ("count all...", "which is the oldest...") are not answerable via top-K vector similarity; an informational hint is shown in the UI.
- **Context budget**: Semantic search candidates are capped at 100 in ingestion; focused chat top-K defaults to 15 (1–15) with a 60 000 character context budget; Analyze scope (Off by default) reads up to 100 documents with a 300 000 character (about 75k tokens) budget guard.
- **Analyze scope on large scopes** is a sample (most relevant first), so its counts are estimates; summaries are coarse. Only tested on watsonx.ai.
