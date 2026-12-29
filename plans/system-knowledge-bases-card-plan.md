# Knowledge Bases Card on System Page Plan

## Overview
Add a **Knowledge Bases** card to the System page (`/system`). The card lists all configured Knowledge Bases (both built-in seeded KBs and custom user-created KBs), displaying the total number of documents contained in each KB. Custom Knowledge Bases include a delete action with a confirmation dialog that cascades deletion to remove the Knowledge Base and all its documents and chunks from the database. Built-in Knowledge Bases are protected from deletion with a distinctive "Built-in" badge.

---

## Sub-Tasks

### Sub-Task 1: Backend Cascading Deletion & Document Count Aggregation
- **Intent**: Ensure the backend accurately counts documents per Knowledge Base and completely cleans up all associated documents, chunks, and source files when a custom Knowledge Base is deleted.
- **Expected Outcomes**:
  - `KnowledgeBaseRecord` returns the document count for each Knowledge Base.
  - Calling `DELETE /knowledge-bases/{id}` deletes all documents (`DOC_CUSTOM`), document chunks (`DOCUMENT_CHUNKS`), and stored source files (`DOCUMENT_FILES`) associated with that custom KB before removing the KB entry itself.
  - `deleteDocument` in `Db2Store` is updated to include `DOC_CUSTOM` in its cleanup sequence.
  - Seeded Knowledge Bases remain strictly protected against deletion (returns 403 Forbidden).
- **Todo List**:
  - [ ] Update `KnowledgeBaseRecord` in `ingestion-openliberty` to include `document_count`.
  - [ ] Update `Db2Store.listKnowledgeBases()` SQL query to aggregate distinct document counts per Knowledge Base.
  - [ ] Update `Db2Store.deleteDocument()` to include `DOC_CUSTOM` in table cleanup.
  - [ ] Implement cascading document deletion in `Db2Store.deleteKnowledgeBase(String id)` for custom KBs.
- **Relevant Context**:
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/KnowledgeBaseRecord.java`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/KnowledgeBasesResource.java`
- **Status**: [x] done

---

### Sub-Task 2: Frontend Data Models and API Integration
- **Intent**: Expose the document count and delete capabilities to the UI components.
- **Expected Outcomes**:
  - The TypeScript `KnowledgeBase` interface contains `document_count?: number`.
  - Next.js API route `DELETE /api/knowledge-bases/[id]` properly passes delete requests through to the Ingestion API and handles error codes.
  - `useKnowledgeBases` hook provides access to refreshed Knowledge Base data including document counts.
- **Todo List**:
  - [x] Update `KnowledgeBase` interface in `ui/lib/ingestion/client.ts` to include `document_count?: number`.
  - [x] Verify `ui/app/api/knowledge-bases/[id]/route.ts` error handling and response contract.
- **Relevant Context**:
  - `ui/lib/ingestion/client.ts`
  - `ui/lib/knowledge-bases/useKnowledgeBases.ts`
  - `ui/app/api/knowledge-bases/[id]/route.ts`
- **Status**: [x] done

---

### Sub-Task 3: Delete Confirmation Dialog Component
- **Intent**: Provide a user-friendly, accessible modal dialog confirming the deletion of a Knowledge Base and all its documents.
- **Expected Outcomes**:
  - A dialog that clearly displays the Knowledge Base name and document count warning the user that deletion cannot be undone.
  - Action buttons for "Cancel" and "Delete" (destructive variant) with loading states and error messaging.
  - On successful deletion, triggers callback to reload data and close the dialog.
- **Todo List**:
  - [x] Create `DeleteKnowledgeBaseDialog` component in `ui/components/knowledge-bases/DeleteKnowledgeBaseDialog.tsx` using `@base-ui/react/dialog` and UI primitives.
  - [x] Implement deletion API call with loading spinner and error display.
- **Relevant Context**:
  - `ui/components/ui/dialog.tsx`
  - `ui/components/ui/button.tsx`
  - `ui/components/knowledge-bases/CreateKnowledgeBaseDialog.tsx`
- **Status**: [x] done

---

### Sub-Task 4: Knowledge Bases Card on System Page
- **Intent**: Render the Knowledge Bases section on the System page matching the visual style of existing System cards (Backend, LLM).
- **Expected Outcomes**:
  - A new `Knowledge Bases` card rendered below the LLM card on `/system`.
  - Lists each Knowledge Base with its icon, name, document count badge or text.
  - Displays a "Built-in" badge for seeded KBs.
  - Displays a delete button (`Trash2` icon) for custom KBs that triggers the `DeleteKnowledgeBaseDialog`.
  - Updates list and document counts after deletion.
- **Todo List**:
  - [x] Create `KnowledgeBasesCard` component or sub-component inside `ui/components/system/SystemPage.tsx`.
  - [x] Hook up `useKnowledgeBases` to load and display KBs with their document counts.
  - [x] Integrate `DeleteKnowledgeBaseDialog` into the card rows.
- **Relevant Context**:
  - `ui/components/system/SystemPage.tsx`
  - `ui/components/ui/card.tsx`
  - `ui/components/ui/badge.tsx`
- **Status**: [x] done

---

### Sub-Task 5: Internationalization (i18n) and Validation
- **Intent**: Ensure all user-visible text is localized into all supported languages (English, Finnish, Swedish, Norwegian, Danish) and project checks pass.
- **Expected Outcomes**:
  - All new keys added across `en.json`, `fi.json`, `sv.json`, `no.json`, and `da.json`.
  - `npm run i18n:check` in `ui/` exits with code 0.
  - `npm run build` and `npm run lint` succeed without errors.
- **Todo List**:
  - [x] Add translation keys for card title, document counts (ICU plural), delete button, confirmation dialog, and built-in badge across all language files (`en.json`, `fi.json`, `sv.json`, `no.json`, `da.json`).
  - [x] Run `npm run i18n:check` in `ui/`.
  - [x] Run `npm run build` and `npm run lint` in `ui/`.
- **Relevant Context**:
  - `ui/messages/en.json`
  - `ui/messages/fi.json`
  - `ui/messages/sv.json`
  - `ui/messages/no.json`
  - `ui/messages/da.json`
  - `AGENTS.md`
- **Status**: [x] done
