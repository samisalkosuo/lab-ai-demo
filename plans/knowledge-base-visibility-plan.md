# Knowledge Base Visibility & Team Sharing Plan

## Top-Level Overview

**Goal:** Allow users to choose visibility when creating a new knowledge base. By default, a newly created knowledge base is private to the user who created it (checkbox unchecked). When the user checks the "Share with all users (Team)" checkbox, the knowledge base becomes accessible to all users. Seeded (pre-defined) knowledge bases remain visible to everyone.

**Approach:**
- Extend the `KNOWLEDGE_BASES` table with `IS_SHARED` (SMALLINT, default `0`) and `CREATED_BY` (VARCHAR(128), default `NULL`) columns.
- Ensure automated schema migration in `SchemaInit.java` so existing databases receive the new columns safely without data loss. Seeded knowledge bases are marked with `IS_SHARED = 1`.
- Update backend `Db2Store` and `KnowledgeBasesResource` to support filtering knowledge bases by user: seeded KBs, shared KBs, and private KBs created by the querying user are returned.
- Update Next.js API routes (`/api/knowledge-bases`) to extract the authenticated username from the session (`auth()`) and pass it to backend operations.
- Update `CreateKnowledgeBaseDialog` to add a checkbox labeled `"Share with all users (Team)"` with helper text `"When unchecked, only you can see and access this knowledge base."`. Default state is unchecked (`false`).
- Provide complete translations for all 5 registered locales (`en`, `fi`, `sv`, `no`, `da`) in compliance with project rules in `AGENTS.md`.

**Decisions confirmed with the user:**
- Checkbox label: `"Share with all users (Team)"`
- Helper text: `"When unchecked, only you can see and access this knowledge base."`
- Default state: Unchecked (`false`, private to creator)

**Constraints and conventions (from `AGENTS.md`):**
- All UI text must be defined in `ui/messages/<locale>.json` (`en`, `fi`, `sv`, `no`, `da`). Real translations must be provided for all locales.
- Server components and route handlers use `getTranslations` / `auth()`. Client components use `useTranslations`.
- Run `npm run i18n:check`, `npm run build`, and `npm run lint` in `ui/` to ensure zero errors.

---

## Sub-Tasks

### 1. Database Schema & Backend Visibility Support (`ingestion-openliberty`)

**Intent:** Update the Db2 schema and backend service to persist knowledge base creator and visibility flags (`IS_SHARED`, `CREATED_BY`) and support user-filtered queries.

**Expected Outcomes:**
- `KNOWLEDGE_BASES` table has `IS_SHARED` (SMALLINT DEFAULT 0) and `CREATED_BY` (VARCHAR(128)).
- `SchemaInit.java` checks for existing tables and adds missing columns automatically during startup (`ALTER TABLE KNOWLEDGE_BASES ADD COLUMN ...`).
- Seeded KBs are seeded with `IS_SHARED = 1` and `CREATED_BY = 'system'`.
- `KnowledgeBaseRecord` model includes `is_shared` and `created_by`.
- `Db2Store.listKnowledgeBases(String username)` filters records: `WHERE kb.IS_SEEDED = 1 OR kb.IS_SHARED = 1 OR kb.CREATED_BY = ?`.
- `KnowledgeBasesResource` handles `@QueryParam("user") String user` on `GET /knowledge-bases` and accepts `is_shared` and `created_by` in `POST /knowledge-bases`.
- `Db2TransferCli.java` includes `IS_SHARED` and `CREATED_BY` columns in table definitions and export/import mapping.

**Todo List:**
- [ ] Update `SchemaInit.java` to define `IS_SHARED` and `CREATED_BY` in `CREATE TABLE KNOWLEDGE_BASES` and add migration alter statements for existing tables.
- [ ] Update `SchemaInit.seedKnowledgeBases` to set `IS_SHARED = 1` for default KBs.
- [ ] Update `KnowledgeBaseRecord.java` with `is_shared` and `created_by` fields and JSON annotations.
- [ ] Update `Db2Store.java` methods (`listKnowledgeBases`, `getKnowledgeBase`, `insertKnowledgeBase`) to support `is_shared` and `created_by`.
- [ ] Update `KnowledgeBasesResource.java` to support `user` query parameter and pass `is_shared` / `created_by` on creation.
- [ ] Update `Db2TransferCli.java` to include the new columns.

**Relevant Context:**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/KnowledgeBaseRecord.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/KnowledgeBasesResource.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java`

**Status:** `[x] done`

---

### 2. UI Ingestion Client & API Routes (`ui/lib/ingestion/` & `ui/app/api/`)

**Intent:** Update the Next.js API layer and Ingestion client to pass user context and visibility parameters to the backend.

**Expected Outcomes:**
- `KnowledgeBase` TypeScript interface includes `is_shared?: boolean` and `created_by?: string | null`.
- `listKnowledgeBases({ user?: string })` passes the `user` query parameter to the Ingestion service.
- `createKnowledgeBase({ name, slug, description?, icon?, is_shared?: boolean, created_by?: string | null })` sends `is_shared` and `created_by` in the POST payload.
- `GET /api/knowledge-bases` resolves the authenticated username from `auth()` and passes it to `listKnowledgeBases`.
- `POST /api/knowledge-bases` resolves the authenticated username and passes `is_shared` and `created_by` to `createKnowledgeBase`.
- Server page `/knowledge-bases/[slug]` resolves user session and validates access for custom KBs.

**Todo List:**
- [ ] Update `KnowledgeBase` type in `ui/lib/ingestion/client.ts` with `is_shared` and `created_by`.
- [ ] Update `listKnowledgeBases` and `createKnowledgeBase` in `ui/lib/ingestion/client.ts` to support user filter and visibility fields.
- [ ] Update `ui/app/api/knowledge-bases/route.ts` to read session user via `auth()` in `GET` and `POST` handlers.
- [ ] Update `ui/app/(main)/knowledge-bases/[slug]/page.tsx` to pass authenticated username when verifying KB access.

**Relevant Context:**
- `ui/lib/ingestion/client.ts`
- `ui/app/api/knowledge-bases/route.ts`
- `ui/app/(main)/knowledge-bases/[slug]/page.tsx`
- `ui/auth.ts`

**Status:** `[x] done`

---

### 3. Create Knowledge Base Dialog Component (`ui/components/knowledge-bases/`)

**Intent:** Add a checkbox to the `CreateKnowledgeBaseDialog` allowing the creator to toggle sharing with all users (Team).

**Expected Outcomes:**
- The dialog contains a checkbox labeled `"Share with all users (Team)"` with the helper description `"When unchecked, only you can see and access this knowledge base."`.
- Checkbox is unchecked (`false`) by default whenever the dialog is opened.
- Submitting the form sends `isShared: boolean` to `POST /api/knowledge-bases`.
- Clean styling consistent with existing form controls and theme variables.

**Todo List:**
- [x] Add `isShared` boolean state in `CreateKnowledgeBaseDialog.tsx` (initialized to `false`, reset on open).
- [x] Render the checkbox with label (`t("fieldShared")`) and hint (`t("fieldSharedHint")`) below the description field.
- [x] Include `isShared` in the request body sent to `/api/knowledge-bases`.

**Relevant Context:**
- `ui/components/knowledge-bases/CreateKnowledgeBaseDialog.tsx`
- `ui/components/ui/input.tsx`

**Status:** `[x] complete`

---

### 4. Internationalization & Project Validation (`ui/messages/`)

**Intent:** Add all required translation strings across all 5 registered languages and validate that all project checks pass.

**Expected Outcomes:**
- `ui/messages/en.json`, `ui/messages/fi.json`, `ui/messages/sv.json`, `ui/messages/no.json`, and `ui/messages/da.json` have complete translations for `knowledgeBases.fieldShared` and `knowledgeBases.fieldSharedHint`.
- `npm run i18n:check` in `ui/` exits with code 0.
- `npm run lint` and `npm run build` in `ui/` pass with zero errors.

**Todo List:**
- [x] Add `knowledgeBases.fieldShared` and `knowledgeBases.fieldSharedHint` to `en.json`.
- [x] Add accurate Finnish translations to `fi.json`.
- [x] Add accurate Swedish translations to `sv.json`.
- [x] Add accurate Norwegian translations to `no.json`.
- [x] Add accurate Danish translations to `da.json`.
- [x] Run `npm run i18n:check`, `npm run lint`, and `npm run build` in `ui/` to ensure no issues.

**Relevant Context:**
- `ui/messages/en.json`
- `ui/messages/fi.json`
- `ui/messages/sv.json`
- `ui/messages/no.json`
- `ui/messages/da.json`
- `AGENTS.md`

**Status:** `[x] done`
