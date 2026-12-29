# Knowledge Bases Conceptual Refactor Plan

## Top-Level Overview

**Goal:** Refactor the UI and routing model from "Documents" to "Knowledge Bases" to accurately represent thematic collections (e.g., *Building Inspections*, *Doctor Visits*, or research topics like *"Suojaudu tietomurroilta ja kyberhyökkäyksiltä"*) and establish the architectural foundation for dynamic Knowledge Base creation and management.

**Scope:**
- **Phase 1 (Completed):** Full conceptual and UI/route refactor — rename sidebar and section headers to Knowledge Bases across all 5 supported locales (`en`, `fi`, `sv`, `no`, `da`), migrate routes from `/documents/[type]` to `/knowledge-bases/[slug]`, update breadcrumbs and component terminology, and organize seed configuration under Knowledge Base schemas with seamless backward compatibility.
- **Phase 2 (Ready for Implementation):** Knowledge Base dynamic management API & UI — database backing table (`KNOWLEDGE_BASES`), dynamic CRUD endpoints, and UI dialogs/pages for creating and customizing new Knowledge Bases.

---

## Sub-Task 1 — Knowledge Base Type System & Seed Configuration

**Intent:** Establish the `KnowledgeBase` domain model in the frontend to replace static document-type abstractions while retaining backward compatibility with the existing Ingestion backend categories.

**Expected Outcomes:**
- Create `ui/lib/knowledge-bases/types.ts` defining `KnowledgeBaseConfig`, metadata field schemas, and helper utilities.
- Migrate seed definitions (`building-inspection`, `doctor-visit`, `project-update`, `social-services-visit`, `traffic-incident`) to be registered as predefined Knowledge Bases.
- Provide backward-compatible adapters so existing ingestion API category strings map smoothly to Knowledge Base IDs/slugs.

**Status:** [x] done

---

## Sub-Task 2 — Sidebar Navigation & Locales Update

**Intent:** Update the primary navigation sidebar to display "Knowledge Bases" as the section header with appropriate icons and localized translations across all registered languages.

**Expected Outcomes:**
- Sidebar section header displays "Knowledge Bases" (collapsible).
- All 5 locale files (`en.json`, `fi.json`, `sv.json`, `no.json`, `da.json`) contain verified translations for Knowledge Bases keys.
- Navigation links point to `/knowledge-bases/[slug]`.

**Status:** [x] done

---

## Sub-Task 3 — Route Migration & Breadcrumbs (`/knowledge-bases/[slug]`)

**Intent:** Move page routes from `/documents/[type]` to `/knowledge-bases/[slug]` for cleaner URL hierarchy and semantics.

**Expected Outcomes:**
- Knowledge Base list page accessible at `/knowledge-bases/[slug]`.
- Document detail page within a Knowledge Base accessible at `/knowledge-bases/[slug]/[id]`.
- Knowledge Base analytics/stats page accessible at `/knowledge-bases/[slug]/stats`.
- Breadcrumbs reflect the hierarchy: *Knowledge Bases / [Knowledge Base Name] / [Document Name]*.
- Permanent or rewrite redirects from `/documents/[type]` to preserve existing bookmarks if opened.

**Status:** [x] done

---

## Sub-Task 4 — UI Component Terminology & Message Namespace Refactor

**Intent:** Align UI headings, filter labels, empty states, and descriptions to refer to Knowledge Bases rather than generic document collections.

**Expected Outcomes:**
- List header shows Knowledge Base title and description (e.g., "Browse, filter and explore documents in {label}").
- Detail page header and tabs clearly indicate document membership inside the active Knowledge Base.
- Translation message files updated cleanly with ICU syntax and without missing keys.

**Status:** [x] done

---

## Sub-Task 5 — RAG Chat & Grounding Alignment

**Intent:** Ensure RAG chat prompts, citations, scope descriptions, and indicator tooltips explicitly reference the active Knowledge Base scope.

**Expected Outcomes:**
- Scoped RAG Chat panel indicates: "Chatting with Knowledge Base: [Name]".
- Prompt context headers and grounding indicators clearly describe Knowledge Base boundaries.
- Empty states and scope reset messages use Knowledge Base phrasing.

**Status:** [x] done

---

## Sub-Task 6 — Phase 2 Foundation: Dynamic Knowledge Base Management Architecture

**Intent:** Establish the backend data model and API contracts needed for users/admins to create, configure, and manage custom Knowledge Bases.

### Technical Specification for Phase 2

#### 1. Db2 Schema (`SchemaInit.java`)
```sql
CREATE TABLE KNOWLEDGE_BASES (
  ID VARCHAR(64) NOT NULL PRIMARY KEY,
  SLUG VARCHAR(64) NOT NULL UNIQUE,
  NAME VARCHAR(256) NOT NULL,
  DESCRIPTION VARCHAR(1024),
  STORED_CATEGORY VARCHAR(64) NOT NULL UNIQUE,
  ICON VARCHAR(64) DEFAULT 'FolderKanban',
  FILTER_SCHEMA_JSON CLOB(64K),
  SUMMARY_FIELDS_JSON CLOB(16K),
  CHART_BREAKDOWN_FIELD VARCHAR(64),
  CREATED_AT TIMESTAMP DEFAULT CURRENT TIMESTAMP,
  UPDATED_AT TIMESTAMP DEFAULT CURRENT TIMESTAMP
);
```

#### 2. REST Endpoints Specification (Ingestion Service / BFF)
- `GET /api/knowledge-bases` — List all registered Knowledge Bases (seeded + custom).
- `POST /api/knowledge-bases` — Create new Knowledge Base (validates slug, category, schema JSON).
- `GET /api/knowledge-bases/[id]` — Retrieve Knowledge Base metadata and document count.
- `PUT /api/knowledge-bases/[id]` — Update title, description, or filter field schemas.
- `DELETE /api/knowledge-bases/[id]` — Remove Knowledge Base and its ingested documents.

#### 3. Management UI Workflow
- Sidebar "Create Knowledge Base" action (or `/knowledge-bases/new` route).
- Form fields:
  - Name (e.g., *"Suojaudu tietomurroilta ja kyberhyökkäyksiltä"*)
  - Identifier / Slug (auto-generated from name)
  - Description / Subject Domain
  - Initial Document Upload (dropzone supporting PDF/Word/Markdown)
  - Optional custom metadata tag filters

**Status:** [x] done
