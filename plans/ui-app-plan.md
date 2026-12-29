# UI Application Plan

## Top-Level Overview

Build a **Next.js end-user UI application** (`ui/`) for RAG and other AI use cases against the existing
ingestion and search backend APIs. The app is deployed as a **fully self-contained container** — nothing
is downloaded from the internet at runtime. All configuration is via environment variables.

The application is built iteratively in phases:

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Project scaffold + container + document browser (typed docs, metadata, filtering, charts) | `[x] done` |
| 2 | Chat with documents (RAG loop) | `[ ] pending` |
| 3 | User document upload (arbitrary types via Ingestion API) | `[ ] pending` |
| 4 | Translation (upload doc, select languages, get translated text/file) | `[ ] pending` |
| 5 | Speech to text (upload audio/video, get transcript, optional translation) | `[ ] pending` |

The UI **orchestrates the RAG loop itself**: embed query via Ingestion API → semantic search via
Ingestion API → assemble context → call LLM provider directly from Next.js API routes (BFF pattern,
keys never exposed to browser).

---

## Architecture

```
Browser
  └─► Next.js App (App Router, TypeScript)
        ├── /app  — page routes
        ├── /app/api  — BFF API routes (server-side only, holds LLM keys)
        ├── /lib/llm  — LLM provider abstraction (watsonx.ai | Ollama | OpenAI)
        ├── /lib/ingestion  — Ingestion API client
        └── /components  — shadcn/ui + custom components

Next.js BFF API routes call:
  ├── Ingestion API  (INGESTION_API_URL) — search, list docs, upload
  └── LLM Provider   (LLM_PROVIDER env) — chat completions, translation, transcription
```

---

## Environment Variables

| Variable | Purpose | Default |
|----------|---------|---------|
| `INGESTION_API_URL` | Base URL of the Python/Java ingestion service | `http://localhost:8000` |
| `LLM_PROVIDER` | Which LLM backend to use: `watsonx` / `ollama` / `openai` | `watsonx` |
| `WATSONX_URL` | watsonx.ai API base URL | — |
| `WATSONX_API_KEY` | watsonx.ai API key | — |
| `WATSONX_PROJECT_ID` | watsonx.ai project ID | — |
| `WATSONX_MODEL_ID` | Model ID to use | `ibm/granite-3-3-8b-instruct` |
| `OLLAMA_URL` | Ollama base URL | `http://localhost:8080` |
| `OLLAMA_AUTH` | Ollama HTTP Basic auth (`user:pass`) | — |
| `OLLAMA_CHAT_MODEL` | Ollama model name | `qwen2.5:3b` |
| `OPENAI_API_KEY` | OpenAI API key | — |
| `OPENAI_MODEL` | OpenAI model name | `gpt-4o-mini` |
| `NEXT_PUBLIC_APP_TITLE` | Browser tab / header title | `AI Demo` |

---

## Sub-Tasks

---

### Sub-Task 1 — Project Scaffold + Container Foundation

**Status**: `[x] done`

**Intent**

Stand up the Next.js project under `ui/` with all dependencies vendored/bundled, Tailwind CSS,
shadcn/ui initialized, Recharts installed, and a working multi-stage Dockerfile that produces a
self-contained image. This is the foundation every subsequent phase builds on.

**Expected Outcomes**

- `ui/` directory exists with a runnable Next.js 14 (App Router) TypeScript project
- `tailwind.config.ts` and shadcn/ui configured; no external CDN references anywhere
- `next.config.ts` uses `output: 'standalone'`
- All env variables listed above are typed in `lib/config.ts` with server-side validation
- `Dockerfile` in `ui/` uses multi-stage build: `node:20-alpine` builder → minimal runtime image
- Container starts with `node server.js` from the standalone output, zero internet calls at runtime
- A placeholder home page renders without errors (`pnpm dev` locally, `docker build` succeeds)
- `.dockerignore` excludes `node_modules`, `.next`, `.env*`

**Todo List**

1. Create `ui/` directory and run `npx create-next-app@latest` with TypeScript, App Router, Tailwind, ESLint, `src/` off
2. Set `output: 'standalone'` in `next.config.ts`
3. Initialize shadcn/ui (`npx shadcn@latest init`) — copy components into repo, confirm zero CDN refs
4. Add Recharts dependency (`pnpm add recharts`)
5. Create `lib/config.ts` — exports typed, validated server-side config object from `process.env`
6. Create `lib/ingestion/client.ts` — typed fetch wrapper for all Ingestion API endpoints
7. Create `lib/llm/index.ts` — factory that reads `LLM_PROVIDER` and returns the right provider module
8. Create `lib/llm/watsonx.ts`, `lib/llm/ollama.ts`, `lib/llm/openai.ts` — stub implementations (interface only, real logic added in Phase 2)
9. Write `ui/Dockerfile` — multi-stage: install deps → build → copy standalone output → minimal runtime
10. Write `ui/.dockerignore`
11. Write `ui/README.md` — local dev setup, env vars reference, container build/run commands
12. Verify `pnpm build` succeeds and standalone output is correct

**Relevant Context**

- Pattern reference for provider abstraction: `ingestion/ingestion/llm/` (base.py, ollama.py, `__init__.py`)
- Pattern reference for config: `ingestion/ingestion/config.py` (pydantic-settings, env-driven)
- Dockerfile pattern: `ingestion/Dockerfile` (multi-stage, builder + runtime)
- `output: 'standalone'` copies only required files; `node server.js` starts the server — no `next start` needed in container

---

### Sub-Task 2 — Shell Layout: Left Panel + Main Area

**Status**: `[ ] pending`

**Intent**

Build the application shell that all use cases live inside: a left navigation panel listing use-case
sections and document types, and a main content area. This layout is the visual frame for every
subsequent feature.

**Expected Outcomes**

- Persistent left sidebar with collapsible sections: **Documents** (sub-items per typed category:
  Building Inspections, Doctor Visits, Project Updates, Social Services, Traffic Incidents) and
  **Tools** (Upload, Translate, Speech to Text — greyed out, coming in later phases)
- Active section is highlighted; clicking a document type navigates to that type's list view
- Responsive: sidebar collapses to icon-only on small screens
- Top header bar with app title (from `NEXT_PUBLIC_APP_TITLE`), health status indicator (calls `GET /health` on load)
- shadcn/ui `Sidebar`, `Button`, `Badge` components used
- Empty main content area placeholder renders without errors

**Todo List**

1. Add shadcn/ui components: `sidebar`, `button`, `badge`, `tooltip`, `separator`
2. Create `app/layout.tsx` — root layout wrapping `<Sidebar>` + `<main>` content slot
3. Create `components/layout/AppSidebar.tsx` — nav items with icons, section grouping, active state
4. Create `components/layout/Header.tsx` — title, health status badge (green/red), environment label
5. Create `app/api/health/route.ts` — proxies `GET {INGESTION_API_URL}/health`, returns JSON
6. Wire routing: `app/page.tsx` redirects to `/documents/building-inspections`
7. Define route structure: `app/documents/[type]/page.tsx` for the five typed categories

**Relevant Context**

- Five typed document categories from Ingestion API: `building-inspection`, `doctor-visit`, `project-update`, `social-services-visit`, `traffic-incident`
- Health endpoint shape from `local/openapi.yaml`: `{ status, db, embedding_provider, llm_provider }`
- Sidebar should list document type display names, not raw API slugs

---

### Sub-Task 3 — Document List View with Metadata Cards + Filtering

**Status**: `[x] done`

**Intent**

For each typed document category, show a paginated list of documents with their metadata displayed as
cards. Users can filter by metadata fields specific to that document type and sort by date/title.
This is the core "document browser" experience.

**Expected Outcomes**

- `app/documents/[type]/page.tsx` fetches document list from `GET /documents` (filtered by type)
- Each document renders as a card: title, summary excerpt, key metadata fields (date, category,
  typed fields like country/municipality for building inspections, etc.)
- Filter bar at the top: text search, date range picker, type-specific dropdowns (e.g. country, building type)
- Pagination (page size 20)
- Sort by: date (newest first default), title A–Z
- Clicking a card navigates to `app/documents/[type]/[id]/page.tsx` (detail view, Sub-Task 4)
- Empty state and loading skeleton rendered correctly
- shadcn/ui `Card`, `Input`, `Select`, `DatePicker`, `Skeleton`, `Pagination` used

**Todo List**

1. Add shadcn/ui components: `card`, `input`, `select`, `skeleton`, `badge`, `popover`, `calendar` (for date range)
2. Create `app/api/documents/route.ts` — BFF proxy: `GET {INGESTION_API_URL}/documents` with forwarded query params
3. Create `components/documents/DocumentCard.tsx` — generic card, accepts typed metadata shape
4. Create `components/documents/DocumentList.tsx` — grid/list of cards, pagination controls
5. Create `components/documents/FilterBar.tsx` — text search + type-specific filter config driven by document type
6. Define `lib/documents/types.ts` — TypeScript interfaces for each document type's metadata shape
7. Implement `app/documents/[type]/page.tsx` — fetches, filters, paginates, renders list
8. Add loading.tsx and error.tsx for the route segment

**Relevant Context**

- Typed metadata shapes from `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java`:
  building inspection has `inspection_date, country, municipality, inspector_name, building_type, construction_year, number_of_floors, primary_materials`
- `GET /documents` endpoint lists documents; filtering may need to be client-side initially if the
  API does not support query params — implement as client-side filter on full list first, note in code
- Sample metadata available in `documents/*/metadata.json` for reference

---

### Sub-Task 4 — Document Detail View

**Status**: `[x] done`

**Intent**

Show the full detail of a single document: all metadata fields, a readable view of the document
content (chunks reassembled), and type-specific visualizations. This is the "examine document" screen.

**Expected Outcomes**

- `app/documents/[type]/[id]/page.tsx` fetches document metadata + chunks via `GET /documents/{id}/chunks`
- Full metadata table rendered at the top (all typed fields, not just summary)
- Document content displayed as scrollable text, with chunk boundaries optionally visible
- Type-specific info panel (e.g. for building inspections: a mini metadata summary sidebar with
  country flag or building type icon)
- Back navigation to the list view preserving filters
- shadcn/ui `Tabs` for switching between "Content", "Metadata", "Chunks" views
- Chat panel placeholder visible but disabled (labelled "Chat — coming soon")

**Todo List**

1. Add shadcn/ui components: `tabs`, `table`, `scroll-area`, `breadcrumb`
2. Create `app/api/documents/[id]/chunks/route.ts` — proxies `GET /documents/{id}/chunks`
3. Create `components/documents/DocumentDetail.tsx` — tabs: Content / Metadata / Chunks
4. Create `components/documents/MetadataTable.tsx` — renders arbitrary key-value metadata object
5. Create `components/documents/ChunkViewer.tsx` — list of chunks with index + text
6. Implement `app/documents/[type]/[id]/page.tsx`
7. Add breadcrumb: Home → Document Type → Document Title

**Relevant Context**

- `GET /documents/{document_id}/chunks` returns list of chunk records per `local/openapi.yaml`
- `GET /documents/{document_id}/file` retrieves original file bytes — useful for download button
- Chunk metadata includes `chunk_index`, `category`, `filename`

---

### Sub-Task 5 — Statistics + Charts Dashboard

**Status**: `[x] done`

**Intent**

Add a statistics/dashboard view per document type (and a global overview) showing aggregate metrics
visualised with Recharts. This gives users at-a-glance insight into the document corpus.

**Expected Outcomes**

- `app/documents/[type]/stats/page.tsx` — per-type stats page reachable from the list view header
- `app/stats/page.tsx` — global overview across all types
- Charts included (minimum viable set):
  - **Bar chart**: document count per category
  - **Line/area chart**: documents ingested over time (by `created_at`)
  - **Pie chart**: distribution by a type-specific field (e.g. building type for inspections, country for doctor visits)
  - **Summary stat cards**: total documents, total chunks, last ingested date
- Data fetched from `GET /documents` (aggregate client-side — no dedicated stats endpoint needed yet)
- All charts use Recharts with Tailwind-consistent colour palette, responsive containers
- Charts are self-contained components, reusable across types

**Todo List**

1. Create `lib/documents/stats.ts` — utility functions: group-by, count-by-date, aggregate from document list
2. Create `components/charts/BarChartCard.tsx` — titled card wrapping a Recharts `<BarChart>`
3. Create `components/charts/PieChartCard.tsx` — titled card wrapping a Recharts `<PieChart>`
4. Create `components/charts/AreaChartCard.tsx` — titled card wrapping a Recharts `<AreaChart>`
5. Create `components/charts/StatCard.tsx` — single large number + label card
6. Create `app/stats/page.tsx` — global dashboard assembling all chart cards
7. Create `app/documents/[type]/stats/page.tsx` — per-type dashboard with type-specific breakdown chart
8. Add "Stats" link to the sidebar under each document type section
9. Add "Overview" entry at the top of the sidebar pointing to `/stats`

**Relevant Context**

- No dedicated stats endpoint exists — aggregate from document list response; document count per type
  can be derived from metadata; timestamps from `created_at` field on chunk records
- Recharts `<ResponsiveContainer>` must wrap all charts so they size correctly in shadcn Card

---

### Sub-Task 6 — LLM Provider Abstraction + watsonx.ai Implementation

**Status**: `[ ] pending`

**Intent**

Implement the real LLM provider abstraction so that chat, translation, and speech-to-text can all
call the same interface. Implement watsonx.ai as the first real provider. Ollama and OpenAI stubs
are fleshed out. Provider is swapped entirely via `LLM_PROVIDER` env variable.

**Expected Outcomes**

- `lib/llm/types.ts` — `LLMProvider` interface: `chat(messages, options)`, `translate(text, from, to)`, `transcribe(audioBuffer, mimeType)`
- `lib/llm/watsonx.ts` — real implementation using watsonx.ai REST API (text generation endpoint)
- `lib/llm/ollama.ts` — real chat implementation using `POST /api/chat`
- `lib/llm/openai.ts` — real chat implementation using OpenAI SDK (`openai` npm package)
- `lib/llm/index.ts` — factory reads `LLM_PROVIDER`, returns correct instance; throws clear error if misconfigured
- All LLM calls go through Next.js API routes — API keys never reach the browser
- A test route `app/api/llm/test/route.ts` — sends a "hello" prompt, returns response (useful for config validation)

**Todo List**

1. Define `lib/llm/types.ts` — `LLMProvider` interface + `ChatMessage`, `ChatOptions`, `ChatResponse` types
2. Implement `lib/llm/watsonx.ts` — use watsonx.ai `/ml/v1/text/generation` endpoint; require `WATSONX_URL`, `WATSONX_API_KEY`, `WATSONX_PROJECT_ID`, `WATSONX_MODEL_ID` from config (ask for watsonx.ai API details at implementation time)
3. Implement `lib/llm/ollama.ts` — `POST {OLLAMA_URL}/api/chat` with Basic auth, stream: false
4. Implement `lib/llm/openai.ts` — use `openai` npm package, `chat.completions.create`
5. Implement `lib/llm/index.ts` — factory function `getLLMProvider(): LLMProvider`
6. Create `app/api/llm/test/route.ts` — POST, calls provider with fixed prompt, returns response
7. Update `ui/README.md` with watsonx.ai config instructions

**Relevant Context**

- watsonx.ai REST API details must be confirmed at implementation time (ask user for API endpoint format, auth mechanism, model ID format)
- Ollama auth pattern from ingestion service: HTTP Basic on every request — `ingestion/ingestion/llm/ollama.py`
- LLM provider factory pattern mirrors `ingestion/ingestion/llm/__init__.py`
- `openai` npm package to be added: `pnpm add openai`

---

### Sub-Task 7 — Chat with Documents (RAG Loop)

**Status**: `[ ] pending`

**Intent**

Wire the full RAG loop into the UI. Users can chat with a single document or across all documents
of a type. The Next.js API route orchestrates: embed query → semantic search → assemble prompt →
LLM call → stream response to browser.

**Expected Outcomes**

- Chat panel activates on document detail view (replacing "coming soon" placeholder from Sub-Task 4)
- Global chat available from the sidebar under each document type
- RAG API route: `app/api/chat/route.ts` — accepts `{ query, document_id?, type?, top_k }`,
  calls `/search/semantic`, assembles context, calls LLM provider, streams response back
- Chat UI: message history, user input box, send button, streaming response rendering
- Source citations shown below each answer: document title + chunk excerpt
- shadcn/ui `ScrollArea`, `Textarea`, `Button` used in chat panel

**Todo List**

1. Create `app/api/chat/route.ts` — orchestration: search → assemble prompt → LLM stream
2. Create `components/chat/ChatPanel.tsx` — message list + input area, accepts `documentId?` and `type?` props
3. Create `components/chat/ChatMessage.tsx` — user/assistant message bubble with source citations
4. Create `components/chat/SourceCitation.tsx` — collapsible chunk excerpt with doc title link
5. Enable chat panel in `components/documents/DocumentDetail.tsx` (remove "coming soon")
6. Add "Chat" entry in sidebar for each document type (cross-document chat)
7. Create `app/documents/[type]/chat/page.tsx` — full-page chat scoped to a document type

**Relevant Context**

- Semantic search endpoint: `POST {INGESTION_API_URL}/search/semantic` — accepts `{ query, top_k }`, returns chunks with `content`, `metadata`, `document_id`
- Prompt assembly pattern: system prompt + context chunks + user question; keep under model token limit
- Streaming: use `ReadableStream` / `TransformStream` in Next.js route handler for SSE-style streaming

---

### Sub-Task 8 — User Document Upload

**Status**: `[ ] pending`

**Intent**

Allow users to upload their own documents of arbitrary types. The file is sent to the Ingestion API
which runs docling extraction + embedding. The new document immediately appears in the document list.

**Expected Outcomes**

- Upload UI accessible from sidebar ("Upload" item, previously greyed out)
- `app/upload/page.tsx` — drag-and-drop file zone, optional category selection, submit button
- Upload progress indicator; success/error feedback
- After successful upload, navigate to the new document's detail view
- BFF route `app/api/documents/upload/route.ts` — streams file to `POST {INGESTION_API_URL}/documents/ingest`
- File type hints shown (PDF, DOCX, MD, images, audio — anything docling supports)

**Todo List**

1. Add shadcn/ui components: `progress`, `alert`, `dialog`
2. Create `app/api/documents/upload/route.ts` — multipart forward to ingestion API
3. Create `components/upload/DropZone.tsx` — drag-and-drop with file type validation UI
4. Create `app/upload/page.tsx` — upload form with category selector, progress, result
5. Enable "Upload" sidebar item (remove greyed-out state)
6. On success, redirect to `/documents/{type}/{id}`

**Relevant Context**

- Ingestion API upload: `POST /documents/ingest?classification=LLM` (multipart with `file` field)
- `IngestResponse` shape: `{ document_id, filename, category, chunk_count }`

---

### Sub-Task 9 — Translation

**Status**: `[ ] pending`

**Intent**

Users can upload a document or paste text, select source and target languages, and receive a
translation. The result is shown in the UI as copyable text. Translation is done via the LLM provider.

**Expected Outcomes**

- Translation UI at `app/translate/page.tsx`, accessible from sidebar
- Two modes: paste text OR upload file
- Language selector for source (auto-detect option) and target
- LLM API route `app/api/translate/route.ts` — sends text to LLM with translation prompt
- Result displayed as formatted text with copy-to-clipboard button
- File upload path: extract text first via Ingestion API extract endpoint (or send raw to LLM if small)

**Todo List**

1. Create `app/api/translate/route.ts` — accepts `{ text, sourceLang, targetLang }`, calls `LLMProvider.translate()`
2. Implement `translate()` in all three LLM providers (uses chat completion with translation system prompt)
3. Create `components/translate/TranslateForm.tsx` — language selectors, text input/upload toggle
4. Create `components/translate/TranslateResult.tsx` — result with copy button, download as .txt
5. Create `app/translate/page.tsx`
6. Enable "Translate" sidebar item

**Relevant Context**

- Translation prompt pattern: `"Translate the following text from {sourceLang} to {targetLang}. Return only the translated text."`
- Language list: define a static `lib/languages.ts` with ISO 639-1 codes + display names
- For file upload path, use the same `DropZone` component from Sub-Task 8

---

### Sub-Task 10 — Speech to Text

**Status**: `[ ] pending`

**Intent**

Users upload an audio or video file and receive a text transcript. The transcript can optionally be
sent to the translation flow. Uses the LLM provider's transcription capability (watsonx.ai Voxtral
model, or Whisper via OpenAI/Ollama).

**Expected Outcomes**

- Speech-to-text UI at `app/speech/page.tsx`, accessible from sidebar
- File upload accepting audio/video formats (mp3, mp4, wav, ogg, webm, m4a)
- Processing indicator (can take time for large files)
- Transcript displayed; "Translate this" button links to translation page with transcript pre-filled
- BFF route `app/api/speech/route.ts` — forwards audio to LLM provider transcription endpoint

**Todo List**

1. Create `app/api/speech/route.ts` — accepts audio file, calls `LLMProvider.transcribe()`
2. Implement `transcribe()` in all three LLM providers (watsonx.ai Voxtral, OpenAI Whisper, Ollama placeholder)
3. Create `components/speech/SpeechUpload.tsx` — file drop zone with format hints
4. Create `components/speech/TranscriptResult.tsx` — transcript text + "Translate" action button
5. Create `app/speech/page.tsx`
6. Enable "Speech to Text" sidebar item
7. Add query-param pre-fill to translate page: `app/translate/page.tsx` reads `?text=` from URL

**Relevant Context**

- watsonx.ai Voxtral: see `local/notes.md` link — implementation details must be confirmed with user at this sub-task
- OpenAI transcription: `openai.audio.transcriptions.create()` with Whisper model
- Ollama transcription: no standard support — mark as "not available" with clear UI message if `LLM_PROVIDER=ollama`
