# Plan: Rewrite README.md and add ARCHITECTURE.md

## Overview

`README.md` is out of date. This plan replaces it with an accurate README that includes an architecture overview. It also adds a detailed `ARCHITECTURE.md` in the repo root that describes each component.

Decisions confirmed with the user:
- `ARCHITECTURE.md` goes in the repo root.
- The README does not mention `config.local.ini`. `aidemo.py` `load_config()` only reads `config.ini` (`aidemo.py:54-67`), so the old merge claim is wrong. Only `config.ini` and `config.ini.sample` are described.
- Only documentation files change. No code changes.

## Known discrepancies in the current README (found in research)

- Liberty is listed as 24. `ingestion-openliberty/Dockerfile` uses `open-liberty:26.0.0.9-full-java21-openj9-ubi-minimal`.
- The Speaches service (STT, port 8000, `kazhar/lab-speaches`) is missing.
- Knowledge Bases, Explore (single-document workspace) and Transcripts (STT) are missing.
- The RHAI and OpenAI LLM providers are missing. The README only names watsonx and Ollama.
- Languages: README says en/fi/sv. `ui/messages/` also has `no.json` and `da.json`. (`AGENTS.md` also says three languages. It is out of scope, but mention it in the final report.)
- The Analyze Scope RAG mode is missing.
- The configurable `EMBEDDING_DIMENSION` is missing.
- The `tools/` CLIs (`ingest_cli.py`, `ingest_sample_data.py`) and the `db2-export`, `db2-import` and `db2-reset` commands of `aidemo.py` are missing.
- The README says the Ollama service is on port 8080. Verify against `config.ini.sample` (also 11434).

## Verification rule for all sub-tasks

Research findings came from a sub-agent. Before stating a fact in the docs, re-check it against the source file (ports, versions, endpoint names, table names, env vars). Some sub-agent claims were inconsistent. For example, it said Explore documents have "no DB persistence", but `EXPLORE_DOCUMENTS` and `EXPLORE_CHUNKS` tables exist. Do not copy claims without checking.

## Sub-Tasks

### 1. Verify facts for the docs

- **Intent**: Confirm the details that both documents depend on, so neither contains guesses.
- **Expected Outcomes**: A short list of confirmed facts is held in working notes. Open points are resolved against source.
- **Todo List**:
  1. Read `aidemo.py` for commands, start order, containers, config handling. Read `config.ini.sample` for every section and key.
  2. Read `ui/package.json`, `ui/Dockerfile`, `ui/lib/config.ts`, `ui/lib/llm/*`, `ui/auth.ts`, `ui/auth.config.ts`, `ui/middleware.ts` (or equivalent), `ui/i18n/config.ts`, `ui/.env.example`.
  3. Read `ui/app/api/chat/rag/route.ts` and `ui/app/api/explore/chat/route.ts` for the RAG flow, including NDJSON events and Analyze Scope.
  4. Read the resources, `Db2Store`, `SchemaInit`, `AppConfig`, `DoclingChunker`, `TextChunker`, `OllamaEmbeddingClient`, `OllamaLlmClient`, `SpeachesClient`, `Classifier` and `Db2TransferCli` in the ingestion service. Confirm the endpoint list and table list.
  5. Read `ingestion-openliberty/README.md`, `ui/README.md`, `ui/messages/README.md`, `tools/*.py`, `local/*.md`, `TODO.md` and `.gitignore` for anything to link or avoid duplicating.
- **Relevant Context**: Paths above. Existing READMEs in `ui/` and `ingestion-openliberty/` stay the detailed reference for their areas. Link to them and don't duplicate them.
- **Status**: [ ] pending

### 2. Write the new README.md

- **Intent**: A concise entry point that is correct and current, with an architecture overview.
- **Expected Outcomes**: `README.md` gives a reader the purpose, the architecture, the services and ports, how to run and configure the system, and links to deeper docs.
- **Todo List**:
  1. Write a short project description covering RAG, document intelligence, speech-to-text and Knowledge Bases.
  2. Write a feature summary (document exploration and stats, scoped RAG chat, single-document chat, general chat, Explore, Translate, Speech-to-Text/Transcripts, Knowledge Bases, system page).
  3. Update the ASCII architecture overview to include Speaches and OpenLDAP, the LLM providers, and the BFF role.
  4. Write the services and ports table with checked versions and images, covering `ui`, `ingestion`, `db2`, `docling`, `ollama`, `speaches` and `openldap`.
  5. Write Getting Started with the `aidemo.py` commands: `start`, `stop`, `restart`, `pull`, `logs`, `build`, `redeploy`, `status`, `db2-export`, `db2-import`, `db2-reset`, and the start order.
  6. Write Configuration covering `config.ini` and `config.ini.sample` only (sections, `ENV_` prefix → container env vars, LLM provider selection). Do not mention `config.local.ini`. Mention the sample tools (`tools/`).
  7. Update the UI languages section to the five registered languages (en, fi, sv, no, da). Link to `AGENTS.md` and `ui/messages/README.md`.
  8. Add a documentation index linking `ARCHITECTURE.md`, `ui/README.md` and `ingestion-openliberty/README.md`.
- **Relevant Context**: Current `README.md`, `aidemo.py`, `config.ini.sample`.
- **Status**: [ ] pending

### 3. Write ARCHITECTURE.md

- **Intent**: Detailed component-level architecture documentation.
- **Expected Outcomes**: `ARCHITECTURE.md` in the repo root documents the system structure, each component's responsibilities and interfaces, and the key data flows.
- **Todo List**:
  1. System context and deployment: containers, the `lab` network, start order and dependencies, volumes, engine (podman/docker), configuration flow (`config.ini` → `ENV_*` → container env).
  2. UI component (Next.js): routes and pages, component groups, BFF API route table, the auth flow (Auth.js with the LDAP Credentials provider, writer/reader roles, edge-safe `auth.config.ts` vs `auth.ts`), i18n (`next-intl`, `NEXT_LOCALE` cookie), the LLM provider abstraction (`LLMProvider`, watsonx, ollama, rhai, openai, `getLLMProvider`, per-feature overrides), session storage behaviour, and the Docker build.
  3. Ingestion service (OpenLiberty): package layout, REST resources and endpoints, ingestion pipeline (Docling convert → chunk → embed → Db2), the typed document categories, search (semantic/keyword/hybrid, filter whitelist), the Explore and Transcripts subsystems, Knowledge Bases, classification, and export/import CLI.
  4. Data layer (Db2): the table list with purposes, vector columns and `EMBEDDING_DIMENSION`, `VECTOR_DISTANCE` search, and schema init on startup.
  5. Supporting services: Docling-serve, Ollama (embeddings and chat), Speaches (STT), OpenLDAP (users, groups, base DN).
  6. Key flows: document ingestion, RAG chat (rewrite → search → grounded prompt → NDJSON streaming events, Analyze Scope), Explore document chat, transcript flow, authentication.
  7. Cross-cutting: configuration reference table, security notes (secrets in `config.ini`, role checks, owner scoping for Explore), and extension points (adding a document type, language or LLM provider).
  8. Include Mermaid diagrams in `ARCHITECTURE.md` (user confirmed): a system and container diagram, an ingestion flow, a RAG chat sequence, and an auth flow. Avoid double quotes and parentheses inside square-bracket node labels. The README keeps its ASCII overview.
- **Relevant Context**: Facts verified in sub-task 1. Existing `ui/README.md` and `ingestion-openliberty/README.md` for detail to link to.
- **Status**: [ ] pending

### 4. Consistency check

- **Intent**: Make sure the two documents agree with each other and with the code.
- **Expected Outcomes**: No broken links, and ports, versions and names are identical in both files.
- **Todo List**:
  1. Check that every relative link in `README.md` and `ARCHITECTURE.md` points to an existing file.
  2. Compare the ports, image names and versions in both docs against `config.ini.sample` and the Dockerfiles.
  3. Confirm there is no mention of `config.local.ini`.
  4. Report the `AGENTS.md` language-list inconsistency to the user without editing it.
- **Relevant Context**: Both new documents.
- **Status**: [ ] pending
