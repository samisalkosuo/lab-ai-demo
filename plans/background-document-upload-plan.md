# Background Document Upload & Processing Plan

## Top-Level Overview

When uploading a document to a knowledge base, text extraction (Docling), metadata extraction (LLM), and chunk embeddings (Ollama + Db2) currently execute synchronously within a single HTTP request. This causes the UI dialog to hang for an indeterminate period of time.

This plan transitions document ingestion to an asynchronous background workflow with a global server-side concurrency lock and real-time application-wide status indication.

### Key Goals
1. **Non-blocking Upload Dialog**: Immediately accept the file (HTTP 202 Accepted) and close the dialog, moving ingestion to the background.
2. **Global Concurrency Protection**: Prevent simultaneous document uploads across all users and tabs to avoid overwhelming Docling, Ollama, and Db2 services.
3. **Application-Wide In-Process Indicator**:
   - Show an animated processing badge in the top Header displaying the active document name.
   - Replace or disable the "Upload Document" button in Knowledge Base views with a "Document in process" indicator and spinner.
4. **Auto-Refresh & Notification on Completion**:
   - Poll for ingestion status across clients.
   - Automatically notify the user and refresh document lists when ingestion completes or fails.
5. **Full Multi-Language Support**: Complete translations for English (`en`), Finnish (`fi`), Swedish (`sv`), Norwegian (`no`), and Danish (`da`).

---

## Sub-Tasks

### Sub-Task 1: Server-Side Ingestion Job Manager & Status API
- **Intent**: Provide a singleton job manager to enforce a global single-task concurrency lock, execute document ingestion in the background, and expose job status via an API endpoint.
- **Expected Outcomes**:
  - `POST /api/knowledge-bases/[id]/ingest` checks the lock, buffers the file, starts background processing, and returns HTTP 202 Accepted immediately.
  - If another upload is attempted while processing, returns HTTP 409 Conflict.
  - `GET /api/knowledge-bases/ingest/status` returns current job status (`isProcessing`, `currentJob`, `lastJob`).
- **Todo List**:
  - [ ] Create `ui/lib/ingestion/jobManager.ts` with singleton state managing active job details and last completed result.
  - [ ] Refactor `ui/app/api/knowledge-bases/[id]/ingest/route.ts` to use `jobManager` for concurrency check and background execution.
  - [ ] Create `ui/app/api/knowledge-bases/ingest/status/route.ts` to return current ingestion status.
- **Relevant Context**:
  - [`ui/app/api/knowledge-bases/[id]/ingest/route.ts`](../ui/app/api/knowledge-bases/[id]/ingest/route.ts)
  - [`ui/lib/ingestion/client.ts`](../ui/lib/ingestion/client.ts)
  - [`ui/lib/knowledge-bases/metadataExtractor.ts`](../ui/lib/knowledge-bases/metadataExtractor.ts)
- **Status**: `[x] done`

---

### Sub-Task 2: Internationalization (i18n) Messages
- **Intent**: Define all user-visible strings for background processing across all registered languages.
- **Expected Outcomes**:
  - Keys added to `en.json`, `fi.json`, `sv.json`, `no.json`, and `da.json`.
  - `npm run i18n:check` exits with code 0.
- **Todo List**:
  - [x] Add `header.processingDocument` to all 5 language files.
  - [x] Add `knowledgeBases.documentInProcess`, `knowledgeBases.documentInProcessTooltip`, `knowledgeBases.processingStarted`, `knowledgeBases.processingSuccess`, and `knowledgeBases.processingError` to all 5 language files.
  - [x] Add `errors.documentAlreadyProcessing` to all 5 language files.
  - [x] Validate message files using `node ui/scripts/check-i18n.mjs`.
- **Relevant Context**:
  - [`ui/messages/en.json`](../ui/messages/en.json)
  - [`ui/messages/fi.json`](../ui/messages/fi.json)
  - [`ui/messages/sv.json`](../ui/messages/sv.json)
  - [`ui/messages/no.json`](../ui/messages/no.json)
  - [`ui/messages/da.json`](../ui/messages/da.json)
- **Status**: `[x] done`

---

### Sub-Task 3: Ingestion Context Provider & Polling Hook
- **Intent**: Manage ingestion status on the client side with periodic polling and provide global state to all UI components.
- **Expected Outcomes**:
  - `IngestionProvider` polls `/api/knowledge-bases/ingest/status` (fast interval during active processing, slow interval when idle).
  - Exposes `isProcessing`, `currentJob`, `lastJob`, and notification state to child components.
  - Registered in `MainLayout`.
- **Todo List**:
  - [ ] Create `ui/lib/context/IngestionContext.tsx` with polling logic, state management, and toast/notification display.
  - [ ] Wrap `IngestionProvider` in `ui/app/(main)/layout.tsx`.
- **Relevant Context**:
  - [`ui/app/(main)/layout.tsx`](../ui/app/(main)/layout.tsx)
  - [`ui/lib/context/ModelContext.tsx`](../ui/lib/context/ModelContext.tsx)
- **Status**: `[x] done`

---

### Sub-Task 4: UI Updates for Header, Toolbar, and Upload Dialog
- **Intent**: Update UI components to reflect background processing status, replace the upload button during processing, and close the upload dialog immediately.
- **Expected Outcomes**:
  - Top `Header` displays an animated badge showing the currently processing document.
  - `DocumentsWithChat` replaces or disables the "Upload Document" button with "Document in process" and a spinner when any document is being processed.
  - `UploadToKnowledgeBaseDialog` closes immediately upon upload submission, displaying any immediate validation error or confirming background start.
  - `DocumentsWithChat` / `DocumentList` automatically refreshes document data when ingestion completes.
- **Todo List**:
  - [ ] Update `ui/components/layout/Header.tsx` to include the active processing badge.
  - [ ] Update `ui/components/documents/DocumentsWithChat.tsx` to show "Document in process" when `isProcessing` is true and handle refresh on completion.
  - [ ] Update `ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx` to dispatch upload and close immediately.
- **Relevant Context**:
  - [`ui/components/layout/Header.tsx`](../ui/components/layout/Header.tsx)
  - [`ui/components/documents/DocumentsWithChat.tsx`](../ui/components/documents/DocumentsWithChat.tsx)
  - [`ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx`](../ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx)
  - [`ui/components/documents/DocumentList.tsx`](../ui/components/documents/DocumentList.tsx)
- **Status**: `[x] done`

---

### Sub-Task 5: Validation & Verification
- **Intent**: Validate code quality, type correctness, i18n rules, and build integrity.
- **Expected Outcomes**:
  - `npm run i18n:check` passes with zero missing keys.
  - `npm run lint` and `npm run build` in `ui/` succeed with no errors.
- **Todo List**:
  - [ ] Run `npm run i18n:check` in `ui/`.
  - [ ] Run `npm run lint` in `ui/`.
  - [ ] Run `npm run build` in `ui/`.
- **Relevant Context**:
  - [`AGENTS.md`](../AGENTS.md)
  - [`ui/package.json`](../ui/package.json)
- **Status**: `[x] done`
