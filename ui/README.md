# AI Demo — UI

Next.js end-user application for RAG and AI use cases. Connects to the Ingestion API for document
search and embedding, and directly calls an LLM provider for chat, translation, and speech-to-text.

## Prerequisites

- Node.js 22+ (the container uses Node.js 24 LTS)
- The Ingestion API running (Python FastAPI or Java OpenLiberty)

## Local development

```bash
# 1. Copy and fill in environment variables
cp .env.example .env.local

# 2. Install dependencies
npm install

# 3. Start dev server (hot reload)
npm run dev
```

## Secrets and config.local.ini

When running via `aidemo.py` (the container orchestration script), configuration comes from
`config.ini` at the repo root. **Never commit secrets to `config.ini`.**

Instead, create a git-ignored `config.local.ini` at the repo root. `aidemo.py` merges it over
`config.ini` at runtime. Example for watsonx.ai:

```ini
[ui]
ENV_WATSONX_API_KEY=<your-ibm-cloud-api-key>
ENV_WATSONX_PROJECT_ID=<your-watsonx-project-id>
```

For local Next.js development, set secrets in `.env.local` (also git-ignored).

Open [http://localhost:3000](http://localhost:3000).

## Features

| Section | Route | Description |
|---------|-------|-------------|
| Overview | `/stats` | Aggregated statistics and charts across all document types |
| Documents | `/documents/[type]` | Browse, filter and explore ingested documents; includes collapsible **RAG Chat side panel** scoped by active filters and search text |
| Document Detail | `/documents/[type]/[id]` | View document content, metadata, chunks, and interactive **Single-Document RAG Chat tab** |
| **Chat** | `/chat` | General-purpose ChatGPT-style chat backed by the configured LLM provider (non-RAG) |
| **Explore Document** | `/tools/explore` | Open one PDF, Markdown or text file: **Original** tab (PDFs), **Content** tab (markdown), translation tabs, and a chat that answers only from that document. Documents are stored per user, so reopening the same file needs no re-processing. See [Explore Document and Translate](#explore-document-and-translate) |
| **Translate** | `/tools/translate` | Translate pasted text between languages. Nothing is stored |
| Tools | — | Speech-to-text *(coming soon)* |

### Explore Document and Translate

- **Explore Document** (`/tools/explore`, components in `components/explore/`): the open document is kept in the URL (`?doc=<id>`), so a refresh keeps it open. Uploading a file the user already has returns the stored document (HTTP `200`, same id) without converting or embedding it again. The recent-documents list is the user's own; another user's document id returns `403` on every route. Chat history and translations are cached per document in `sessionStorage` (see Per-tab session memory) and removed when the document is deleted. Translations are cached as text only.
- **Translate** (`/tools/translate`, `components/translate/`): source language (auto-detect or one of the registered languages), target language, side-by-side input and output, copy, download, cancel. Same-language selection disables the Translate button. Long text is split into chunks of at most 6 000 characters, which `lib/explore/translate-chunks.ts` translates one after another; the size limit is `LLM_TRANSLATE_MAX_CHARS`.
- **BFF routes** (all take the owner from the session; an `owner` sent by the browser is ignored, and errors are `{ "error": "<translated>" }`):

| Route | Description |
|-------|-------------|
| `GET`, `POST /api/explore/documents` | List the user's recent documents (`?limit=`); upload a file (multipart `file`): `201` new, `200` already stored |
| `GET`, `DELETE /api/explore/documents/{id}` | Metadata (also updates last opened); delete the document and its chunks |
| `GET /api/explore/documents/{id}/markdown` | `{ "markdown": "..." }` |
| `GET /api/explore/documents/{id}/file` | Original bytes with the stored content type (used by the PDF viewer) |
| `POST /api/explore/chat` | `{ documentId, messages, top_k?, model? }`; NDJSON stream like `/api/chat/rag` (`step`, `sources`, `token`, `done`, `error`), searching only this document |
| `POST /api/explore/translate` | `{ text, targetLanguage, sourceLanguage?, model? }` returns `{ "content": "..." }` |

- **Message namespaces:** `explore.*`, `translateTool.*`, `sidebar.exploreDocument`, the `errors.explore*` and `errors.translate*` keys, and the `rag.*` keys for explore source labels (`sourceChunk`, `sourcePage`, `answerFailed`).

### Per-tab session memory

Filters, the chat panel state, chat conversations (list-page chat, per-document chat tab,
general `/chat`), RAG settings (top-K, analyze) and unsent input text are remembered while you
navigate to other pages and back. They are stored in the browser's `sessionStorage`, so:

- each browser tab/window (and each browser or machine) has its own independent memory,
  which lets you investigate several documents in parallel sessions;
- data is keyed by the logged-in username and cleared on **sign out** and whenever the
  login page is shown, so a new login always starts fresh;
- closing the tab discards it; nothing is stored on the server.

A reply that is still streaming when you navigate away is aborted and kept as a *stopped*
partial answer. Note that a browser's "Duplicate tab" copies the current memory once.

## Languages (i18n)

The UI uses [`next-intl`](https://next-intl.dev) without language-prefixed URLs. Supported languages: English (`en`, default), Finnish (`fi`), Swedish (`sv`), Norwegian (`no`) and Danish (`da`).

- **Selector:** in the header next to the username, and in the top-right corner of the login page.
- **Persistence:** the `NEXT_LOCALE` cookie (1 year, per browser). Logout does not clear it, so the language is remembered after logging out and in again. Nothing is stored on the server. Without a cookie the UI is in English; the browser's `Accept-Language` is not used.
- **Where the text is:** one JSON file per language in `messages/` (`en.json` is the reference). The language registry is `i18n/config.ts`.
- **Scope:** all UI text, dates and numbers, and the error messages returned by `app/api/**`. Document content, LLM answers and messages from the ingestion backend are not translated.

Rules for UI development (no hardcoded text, add keys to all language files in the same change) are in the root [`AGENTS.md`](../AGENTS.md).

```bash
npm run i18n:check   # all language files have the same keys and placeholders as en.json
```

To add a language, copy `messages/en.json` to `messages/<code>.json`, translate it, add the language to `i18n/config.ts` and run the check. Details are in [`messages/README.md`](messages/README.md).

## Authentication

The UI requires login. Authentication is handled by [Auth.js v5](https://authjs.dev/) with a
Credentials provider that binds to the **OpenLDAP** container (`openldap-demo`, port `1389`).

### Roles

| LDAP group | Role | Permissions |
|---|---|---|
| `cn=admins,ou=groups,dc=sirius,dc=com` | `writer` | Full access — read + document and knowledge base ingest/create/delete |
| `cn=users,ou=groups,dc=sirius,dc=com` | `reader` | Read-only — browse, search, chat |

Default demo accounts (from `config.ini.sample`, `[DEFAULT]` section):

| Username | Password | Role |
|---|---|---|
| `admin` | `passw0rd` | writer |
| `user1` | `passw0rd` | reader |

### Local development

When running outside the container network, point `LDAP_URL` at the exposed port:

```env
LDAP_URL=ldap://localhost:1389
LDAP_ADMIN_PASSWORD=passw0rd
AUTH_SECRET=<generate: openssl rand -base64 32>
```

The admin bind DN (`cn=admin,dc=sirius,dc=com`) is fixed in the container image and cannot be
overridden. All other LDAP values default to the container lab network settings.

## Environment variables

### General

| Variable | Description | Default |
|----------|-------------|---------|
| `INGESTION_API_URL` | Base URL of the Ingestion API | `http://localhost:8000` |
| `NEXT_PUBLIC_APP_TITLE` | Browser tab title | `AI Demo` |
| `SEED_SAMPLE_DOCUMENTS` | On startup, ingest the documents in `sample-documents/` if all 5 built-in Knowledge Bases are empty. Set to `false` to disable | `true` |

### Auth / LDAP

| Variable | Description | Default |
|----------|-------------|---------|
| `AUTH_SECRET` | Secret used to sign JWT session tokens — **must be set in production** | — |
| `LDAP_URL` | LDAP server URL | `ldap://openldap-demo:1389` |
| `LDAP_BASE_DN` | Base DN for all LDAP searches | `dc=sirius,dc=com` |
| `LDAP_ADMIN_PASSWORD` | Password for the admin bind user | `passw0rd` |
| `LDAP_USERS_OU` | OU containing user entries | `ou=users` |
| `LDAP_WRITERS_GROUP` | Full DN of the writers/admins group | `cn=admins,ou=groups,dc=sirius,dc=com` |
| `LDAP_READERS_GROUP` | Full DN of the readers/users group | `cn=users,ou=groups,dc=sirius,dc=com` |

### LLM provider — global defaults

These values apply to **all features** unless overridden by a feature-specific prefix (see below).

| Variable | Description | Default |
|----------|-------------|---------|
| `LLM_PROVIDER` | LLM backend: `watsonx` / `ollama` / `openai` | `watsonx` |
| `WATSONX_URL` | watsonx.ai API base URL (e.g. `https://eu-de.ml.cloud.ibm.com`) | — |
| `WATSONX_API_KEY` | IBM Cloud API key — used for IAM token exchange *(secret, never prefixed)* | — |
| `WATSONX_PROJECT_ID` | watsonx.ai project ID *(secret, never prefixed)* | — |
| `WATSONX_MODEL_ID` | watsonx.ai model ID | `ibm/granite-3-3-8b-instruct` |
| `OLLAMA_URL` | Ollama base URL | `http://localhost:8080` |
| `OLLAMA_AUTH` | Ollama HTTP Basic auth `user:pass` *(shared, never prefixed)* | — |
| `OLLAMA_CHAT_MODEL` | Ollama chat model name | `qwen2.5:3b` |
| `OPENAI_API_KEY` | OpenAI API key *(secret, never prefixed)* | — |
| `OPENAI_MODEL` | OpenAI model name | `gpt-4o-mini` |

> **watsonx.ai authentication:** The provider performs IAM token exchange automatically.
> It posts your `WATSONX_API_KEY` to `https://iam.cloud.ibm.com/identity/token` on first use,
> caches the bearer token, and refreshes it 60 s before expiry.
> The chat endpoints used are `/ml/v1/text/chat` and `/ml/v1/text/chat_stream`
> (API version `2024-05-31`) with `model_id` + `project_id` in the request body —
> not the legacy `/ml/v1/text/generation` prompt endpoint.

### LLM provider — per-feature overrides

Each feature (`CHAT`, `DOCUMENTS`) can override the provider and model independently.
A prefixed variable takes precedence over the global default; if absent the global value is used.
Credentials (API keys, auth strings, project IDs) are always read from the unprefixed variables.

| Variable | Overrides | Description |
|----------|-----------|-------------|
| `CHAT_LLM_PROVIDER` | `LLM_PROVIDER` | Provider used by the Chat page |
| `CHAT_OLLAMA_URL` | `OLLAMA_URL` | Ollama URL for Chat |
| `CHAT_OLLAMA_CHAT_MODEL` | `OLLAMA_CHAT_MODEL` | Ollama model for Chat |
| `CHAT_WATSONX_MODEL_ID` | `WATSONX_MODEL_ID` | watsonx.ai model for Chat |
| `CHAT_OPENAI_MODEL` | `OPENAI_MODEL` | OpenAI model for Chat |
| `DOCUMENTS_LLM_PROVIDER` | `LLM_PROVIDER` | Provider used by document features |
| `DOCUMENTS_OLLAMA_URL` | `OLLAMA_URL` | Ollama URL for document features |
| `DOCUMENTS_OLLAMA_CHAT_MODEL` | `OLLAMA_CHAT_MODEL` | Ollama model for document features |
| `DOCUMENTS_WATSONX_MODEL_ID` | `WATSONX_MODEL_ID` | watsonx.ai model for document features |
| `DOCUMENTS_OPENAI_MODEL` | `OPENAI_MODEL` | OpenAI model for document features |

**Example — use Ollama for Chat, watsonx for Documents:**

```bash
LLM_PROVIDER=watsonx
WATSONX_API_KEY=your-api-key
WATSONX_PROJECT_ID=your-project-id

CHAT_LLM_PROVIDER=ollama
CHAT_OLLAMA_URL=http://localhost:11434
CHAT_OLLAMA_CHAT_MODEL=llama3.2
```

## Container build and run

```bash
# Build image
podman build -t ai-demo-ui:latest .

# Run with environment variables
podman run -it --rm \
  --network=host \
  -e INGESTION_API_URL=http://localhost:8000 \
  -e LLM_PROVIDER=watsonx \
  -e WATSONX_URL=https://eu-de.ml.cloud.ibm.com \
  -e WATSONX_API_KEY=your-api-key \
  -e WATSONX_PROJECT_ID=your-project-id \
  -p 3000:3000 \
  ai-demo-ui:latest
```

Open [http://localhost:3000](http://localhost:3000).

## Validate LLM provider config

```bash
# Test the documents provider
curl -X POST http://localhost:3000/api/llm/test

# Send a chat message
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hello!"}]}'
```

## Architecture

```
Browser → Next.js App (port 3000)
            ├── /api/health           → proxies GET /health from Ingestion API
            ├── /api/documents        → proxies document list/detail from Ingestion API
            ├── /api/chat/rag         → scoped RAG chat (rewrite → search → stream)
            ├── /api/chat             → general-purpose plain chat (CHAT_LLM_PROVIDER)
            ├── /api/llm/test         → smoke-tests the documents LLM provider
            ├── /api/explore/*        → Explore Document: documents, markdown, file, chat, translate
            ├── /api/documents/[id]/translate → translates a stored document (document detail page)
            └── /api/speech           → Speech-to-text (coming soon)

Next.js BFF API routes call:
  ├── Ingestion API  (INGESTION_API_URL, port 9080) — Db2 vector search & metadata
  └── LLM Provider   (watsonx.ai / Ollama / OpenAI) — chat & streaming completions
```

## LLM provider abstraction

The `lib/llm/` module exposes a `getLLMProvider(feature)` factory that returns a provider instance
configured for the given feature (`"chat"` or `"documents"`). Each feature resolves its own
provider and model settings via prefixed env vars, falling back to the global defaults.

### chatStream

All providers implement `chatStream(messages, options?): AsyncIterable<string>` which yields
text chunks as they arrive:

- **Ollama** — `stream: true` on `/api/chat`; parses NDJSON lines (`message.content`).
- **watsonx.ai** — `/ml/v1/text/chat_stream`; parses SSE lines (`choices[0].delta.content`).
- **OpenAI** — `stream: true` on `/v1/chat/completions`; parses SSE lines (`choices[0].delta.content`).

To add a new provider:

1. Create `lib/llm/myprovider.ts` implementing the `LLMProvider` interface from `lib/llm/types.ts`
2. Add a case to the switch in `lib/llm/index.ts`
3. Add configuration variables to `lib/config.ts` and `.env.example`

To add a new feature with its own LLM config:

1. Add the feature name to the `LLMFeature` union type in `lib/config.ts`
2. Call `getLLMProvider("myfeature")` from the new BFF API route
3. Document the `MYFEATURE_*` override variables here


## RAG Chat Pipeline

The UI provides two distinct RAG chat interfaces powered by `/api/chat/rag`:
1. **Document Detail Chat Tab** (`/documents/[type]/[id]`): Scoped strictly to the open document. Suggests questions tailored to single-document review.
2. **Document List Side Panel** (`/documents/[type]`): Opens alongside the document grid. Automatically derives its retrieval scope from the list filter bar (metadata fields and free-text search). Users can refine filters while conversing; the conversation history is preserved.

### Flow and NDJSON Event Stream

```
[User Question] + [Scope] + [History]
                 │
                 ▼
       /api/chat/rag (BFF)
                 │
  ┌──────────────┴──────────────┐
  │ Has conversation history?   │
  │   YES → LLM Query Rewrite   │ ── event: {"event":"step","step":"rewriting"}
  │   NO  → Use raw question    │
  └──────────────┬──────────────┘
                 │
                 ▼
     Ingestion Semantic Search    ── event: {"event":"step","step":"searching"}
     (POST /search/semantic)      ── event: {"event":"sources","sources":[...]}
                 │
                 ▼
       Grounded LLM Prompt        ── event: {"event":"step","step":"generating"}
       (Analyze scope: extra "reading" step, up to 100 documents, see below)
                 │
                 ▼
        LLM Token Streaming       ── event: {"event":"token","token":"..."}
                 │
                 ▼
             Complete             ── event: {"event":"done","model":"...","provider":"..."}
```

- **Query Rewriting:** Follow-up questions (e.g., "What are the recommendations for them?") are rewritten into standalone search queries before embedding.
- **Grounded Prompting:** The LLM is instructed to answer strictly using the retrieved numbered context (`[1]`, `[2]`), reply "I could not find information about that in the available documents" when unsupported, and answer in the language of the user's question.
- **Citations and Context Inspection:** Answers render `[1]` citation badges that link directly to the referenced document. Each answer includes two collapsed-by-default toggles: **Sources (N)**, which expands to the list of source chips, and an expandable **Retrieved context** accordion showing verbatim chunk text and relevance percentage (calculated from Db2 cosine distance).

### Analyze Scope (overview mode)

Top-K retrieval reads only the most relevant documents, so it cannot answer "what are the main issues across these inspections?". The all-documents chat therefore has an opt-in **Analyze scope** setting (chat settings, gear icon). It is hidden on the single-document tab.

| Setting | Values | Default |
|---|---|---|
| Top-K (normal chat) | 1–15 | 15 |
| Analyze scope | Off / On / Auto | Off |
| Max documents | 1–100 | 50 |
| Detail | Summary / Full text / Auto | Auto |
| Full text up to (Auto detail) | documents | 40 |

- **Off:** normal focused chat. Best for precise questions about specific details.
- **On:** always read up to *Max documents*, most relevant first. If the scope is larger, the answer is labelled "based on a sample of N of M documents".
- **Auto:** analyze only when the whole scope fits in *Max documents* (complete coverage), otherwise behave like Off. The scope size is the document count shown by the list grid (the filter bar), sent as `analyze.scope_count`.
- **Detail Auto:** sends full text when at most *Full text up to* documents are sent, otherwise the stored summary plus key metadata.
- The prompt asks for themes with approximate counts and citations of representative documents. A character budget (`ANALYZE_CONTEXT_CHAR_LIMIT = 300000`, about 75k tokens) downgrades full text to summaries, then drops the least relevant documents, so the 131k-token context window is never exceeded.
- The route emits an extra `reading` step and an `analysis` object (`read`, `total`, `sampled`, `detail`, `approx_tokens`) on the `sources` event; the UI shows it as a coverage note above the answer.
- Request: `POST /api/chat/rag` accepts `"analyze": {"mode":"off|on|auto","max_docs":50,"detail":"summary|full|auto","full_text_limit":40,"scope_count":123}`. It is ignored for single-document scope.

Measured with watsonx.ai `mistral-small-3-1-24b-instruct-2503` on 1 024 building inspections (time to first token / total): focused 15 docs about 5 s / 5 s; 30 docs full text about 5 s / 10 s; 100 summaries about 5 s / 11 s; 100 full texts (about 63k tokens) about 8 s / 34 s.

### Scope and Filter Contract

- Filters applied in the UI (`DOCUMENT_TYPES[].filterFields[].key`) map directly to server-side SQL filters against the typed Db2 tables (`DOC_*`).
- Filter keys are strictly validated against the server whitelist in the Ingestion API.
- Free-text scope filtering matches case-insensitively against title, summary, and filename.

### Known Limitations

- **Aggregate Questions:** High-level counting or sorting questions (e.g., "How many buildings were inspected in 2024?" or "Which building is the oldest?") cannot be answered reliably by top-K vector similarity search. The UI displays an informational hint.
- **Top-K Retrieval Budget:** Default is 15 chunks (configurable 1–15 in settings). Chunks have a character cap (`CHUNK_CHAR_LIMIT = 4000`, `TOTAL_CONTEXT_CHAR_LIMIT = 60000` for focused chat). A larger top-K gives better recall; in testing "Which buildings have cracks in concrete walls?" found nothing with 5 documents but the right buildings with 15.
- **Candidate Cap:** The Ingestion service caps semantic search candidates at 100 records (the Analyze scope maximum).
- **Analyze scope is a sample for large scopes:** with more than *Max documents* documents in scope, counts are estimates over the most relevant documents, not exact totals. Summaries are coarse; details only appear in full text. Only watsonx.ai was tested with large prompts; smaller local models may need a lower *Max documents*.

---

## Demo Script

Follow these steps to demonstrate the full capabilities of the RAG Chat system:

### Scenario 1: Single-Document Inspection Chat
1. Navigate to **Building Inspections** (`/documents/building-inspection`).
2. Click any document card (e.g., a municipal office or residential report) to open the detail view.
3. Switch to the **Chat** tab.
4. Click a suggested question chip: *"What issues were found and what are the recommendations?"*
5. Observe:
   - Scope badge displays *"This document"*.
   - Streamed answer cites `[1]`.
   - Expand the **Retrieved context** drawer to show the raw chunk snippet and relevance score.

### Scenario 2: All-Documents Chat (Broad Scope)
1. Navigate back to **Building Inspections** (`/documents/building-inspection`).
2. Click the **Chat** button in the top right to open the side panel.
3. Click the chip: *"What structural issues are reported across buildings?"*
4. Observe citations `[1]`, `[2]`, `[3]`, etc. spanning multiple different buildings.

### Scenario 3: Scoped Chat with Metadata Filters
1. With the side panel still open, type `Ranua` into the **Municipality** filter field.
2. Notice the document count updates to `2 documents` and the scope badge reflects `Municipality: Ranua`.
3. Ask: *"What buildings were inspected in Ranua?"*
4. Observe that only the 2 Ranua inspection reports are retrieved and cited.

### Scenario 4: Follow-up Question (Query Rewriting)
1. Continuing the Ranua conversation, ask: *"What are the recommendations for them?"*
2. Observe the step indicator: `Rewriting follow-up question…` followed by `Searching documents…` and `Generating answer…`.
3. Notice the rewritten search successfully retrieves the Ranua documents and answers the question in context.

### Scenario 5: Cross-language question (Finnish question, English documents)
1. In the same chat, ask: *"Mitä paloturvallisuuteen liittyviä puutteita Ranuan rakennuksissa on?"*
2. Observe that the answer is written in Finnish and cites the Ranua reports with `[1]`, `[2]`.
3. Caveat: the Finnish wording from `mistral-small-3-1-24b-instruct-2503` is understandable but not always accurate. In testing it once described fire doors as smoke detectors and once produced a non-existent word. Always check the claim against the cited source in the Retrieved context panel. This makes a good point about why citations matter.

### Scenario 6: Out-of-Scope / Anti-Hallucination Guard
1. Ask an unrelated question: *"Who was the Roman emperor in 44 BC?"*
2. Observe the grounded refusal: *"I could not find information about that in the available documents."*

### Scenario 7: Zero-Match Filter State
1. In the filter bar, enter a non-existent municipality (e.g. `Atlantis`).
2. Notice the grid shows 0 documents, and the chat panel displays *"No documents match the current filters"* with message sending disabled.

### Scenario 8: Independent General Chat
1. Click **Chat** in the left sidebar (`/chat`).
2. Ask any general question (e.g., *"Write a Python function to reverse a string"*).
3. Confirm general chat functions as a direct plain-chat LLM interface without document retrieval.
