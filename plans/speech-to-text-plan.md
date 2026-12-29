# Speech to Text Tool and Speaches Container Integration Plan

## Top-Level Overview

This plan introduces the **Speech to Text** tool into the AI Demo suite and integrates the `docker.io/kazhar/lab-speaches:latest` Whisper container into the system architecture alongside existing services (Db2, Ollama, Docling, OpenLDAP, Ingestion, UI).

Users can upload audio or video files (MP3, WAV, M4A, OGG, MP4, WebM, etc.), have speech transcribed into text and timestamped subtitles (SRT, VTT, Verbose JSON segments), store and revisit transcripts, and translate the extracted content into other supported languages.

| Item | Summary |
|---|---|
| **Container** | `speaches` (`docker.io/kazhar/lab-speaches:latest`) managed in `aidemo.py` and configured in `config.ini` |
| **Storage** | Transcripts stored in Db2 per-user (`EXPLORE_TRANSCRIPTS` table). Raw audio/video media storage in Db2 is configurable via `STORE_MEDIA_FILES` (default `false` to prevent DB bloat) |
| **Output Formats** | Plain text (`.txt`), SubRip Subtitles (`.srt`), WebVTT (`.vtt`), and structured timestamped JSON segments |
| **Translation** | Integration with LLM translation to translate transcripts and subtitle lines preserving timecodes |
| **UI** | Interactive workspace at `/tools/speech-to-text` accessible from the sidebar |

---

## Architectural Decisions & Scope

1. **Speaches Container (`speaches`):**
   - Image: `docker.io/kazhar/lab-speaches:latest` (CPU-only, no GPU passthrough needed)
   - Default Port: `8000:8000`
   - Orchestrated via `aidemo.py` in `START_ORDER`: `["db2", "openldap", "ollama", "docling", "speaches", "ingestion", "ui"]`

2. **Storage & Retention Model:**
   - Transcripts metadata, extracted plain text, SRT, VTT, and segment timing JSON are stored in Db2 per-user (`EXPLORE_TRANSCRIPTS`).
   - Content hash (SHA-256 of uploaded media) prevents redundant transcription if the same file is uploaded again by the user.
   - `STORE_MEDIA_FILES=false` (default): Only the transcript and timing data are persisted in Db2. In the active browser session, the local file is used for audio/video preview via object URLs.
   - `STORE_MEDIA_FILES=true` (configurable): Stores the raw media BLOB in Db2 so media playback is available upon subsequent visits.

3. **Formats & Capabilities:**
   - Speaches Whisper API endpoint `/v1/audio/transcriptions` is used.
   - Subtitle generation: Native SRT and VTT outputs from Whisper.
   - Translation: Translate transcribed text or subtitle segments using the existing multi-language LLM translation pipeline.

4. **Multi-Language UI Compliance:**
   - All user-facing strings added to `ui/messages/{en,fi,sv,no,da}.json` under `stt.*` namespace.
   - Strict validation with `npm run i18n:check` and `npm run build`.

---

## Sub-Tasks

### Sub-Task 1: Speaches Container Configuration and Orchestration

**Intent:** Configure the Speaches container in `config.ini`, `config.ini.sample`, and `aidemo.py` so it starts cleanly with other services.

**Expected Outcomes:**
- `config.ini` and `config.ini.sample` include the `[speaches]` section and `ENV_SPEACHES_URL` in `[ingestion]` and `[ui]`.
- `aidemo.py` starts and stops `speaches` in `START_ORDER`.
- Health/readiness checks in `aidemo.py` verify Speaches availability.

**Todo List:**
1. [ ] Add `[speaches]` container section to `config.ini.sample` and `config.ini` (`IMAGE=docker.io/kazhar/lab-speaches:latest`, `CONTAINER_NAME=speaches-server`, `PORTS=8000:8000`).
2. [ ] Add `ENV_SPEACHES_URL=http://speaches-server:8000` to `[ingestion]` and `[ui]` in `config.ini.sample` and `config.ini`.
3. [ ] Add `ENV_STORE_MEDIA_FILES=false` to `[ingestion]` in `config.ini.sample` and `config.ini`.
4. [ ] Update `START_ORDER` in `aidemo.py` to include `"speaches"`.
5. [ ] Update `aidemo.py` health/service commands if applicable.

**Relevant Context:**
- `aidemo.py:48` (`START_ORDER`)
- `config.ini:45-95` (Container definitions)
- `config.ini.sample:1-60`

**Status:** `[x] done`

---

### Sub-Task 2: Database Schema & Ingestion Backend (OpenLiberty)

**Intent:** Add persistent transcript storage in Db2 and the JAX-RS REST endpoints in `ingestion-openliberty` to process audio/video via Speaches.

**Expected Outcomes:**
- Table `EXPLORE_TRANSCRIPTS` created automatically on startup by `SchemaInit`.
- `Db2Store` provides CRUD methods for transcript records.
- `SpeachesClient` communicates with Speaches `/v1/audio/transcriptions`.
- `TranscriptsResource` exposes endpoints for upload, listing, retrieval, and deletion.

**Todo List:**
1. [ ] Add `EXPLORE_TRANSCRIPTS` table creation in `SchemaInit.java` and `Db2TransferCli.java`:
   - `TRANSCRIPT_ID` (VARCHAR 36, PK)
   - `OWNER` (VARCHAR 128)
   - `CONTENT_HASH` (VARCHAR 64)
   - `FILENAME` (VARCHAR 512)
   - `MIME_TYPE` (VARCHAR 128)
   - `FILE_SIZE` (BIGINT)
   - `DURATION_SECONDS` (DOUBLE)
   - `LANGUAGE` (VARCHAR 16)
   - `ORIGINAL_FILE` (BLOB 500M, nullable)
   - `TEXT` (CLOB 50M)
   - `SRT` (CLOB 50M)
   - `VTT` (CLOB 50M)
   - `RAW_JSON` (CLOB 50M)
   - `MODEL` (VARCHAR 256)
   - `CREATED_AT` / `LAST_OPENED_AT` (TIMESTAMP)
2. [ ] Create `SpeachesClient.java` to call `http://speaches-server:8000/v1/audio/transcriptions` with multipart file upload and parse verbose JSON / SRT / VTT outputs.
3. [ ] Add database helper methods in `Db2Store.java` (`insertTranscript`, `findTranscriptById`, `findTranscriptByHash`, `listTranscriptsByOwner`, `deleteTranscript`).
4. [ ] Create `TranscriptsResource.java` (under `/explore/transcripts`) handling:
   - `POST /explore/transcripts` (upload media, transcribe, store, return transcript DTO)
   - `GET /explore/transcripts` (list user's transcripts)
   - `GET /explore/transcripts/{id}` (fetch details)
   - `GET /explore/transcripts/{id}/file` (stream original media if stored)
   - `DELETE /explore/transcripts/{id}` (delete record)

**Relevant Context:**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingClient.java` (reference client)
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/explore/ExploreResource.java`

**Status:** `[x] done`

---

### Sub-Task 3: BFF API Routes & Client Integration in UI

**Intent:** Provide server-side API routes in Next.js connecting the frontend to the OpenLiberty transcripts endpoints and LLM translation.

**Expected Outcomes:**
- `ui/lib/ingestion/client.ts` contains typed transcript client methods.
- Next.js API routes under `ui/app/api/explore/transcripts/` proxy user-scoped requests securely.
- Translation endpoint supports transcript text and subtitle translation.

**Todo List:**
1. [ ] Define TypeScript types for `TranscriptDocument`, `TranscriptSegment`, and DTOs in `ui/lib/ingestion/client.ts`.
2. [ ] Implement API client functions in `ui/lib/ingestion/client.ts`: `uploadTranscript`, `getTranscripts`, `getTranscript`, `deleteTranscript`.
3. [ ] Create Next.js API routes:
   - `ui/app/api/explore/transcripts/route.ts` (GET list, POST upload)
   - `ui/app/api/explore/transcripts/[id]/route.ts` (GET detail, DELETE)
   - `ui/app/api/explore/transcripts/[id]/file/route.ts` (GET media file stream)
   - `ui/app/api/explore/transcripts/[id]/translate/route.ts` (translate transcript content)

**Relevant Context:**
- `ui/lib/ingestion/client.ts`
- `ui/app/api/explore/documents/route.ts`
- `ui/app/api/explore/translate/route.ts`

**Status:** `[x] done`

---

### Sub-Task 4: UI Components & Speech-to-Text Workspace

**Intent:** Build the frontend user interface for uploading media, viewing transcripts/subtitles, interacting with timestamped segments, and translating results.

**Expected Outcomes:**
- Navigation item `/tools/speech-to-text` enabled in `AppSidebar.tsx` (replaces disabled "Soon" state).
- `/tools/speech-to-text` page with dropzone, recent transcripts list, and full workspace.
- Tabbed transcript viewer:
  - **Text tab**: Editable/copyable full text with word/character counts.
  - **Subtitles tab**: Timed subtitle view with SRT / VTT toggle and download buttons.
  - **Segments tab**: Interactive timestamped segment cards with click-to-seek or timestamp copy.
  - **Translate tab**: Translate transcript into any target language with side-by-side or tabbed view.
- Media player preview for audio and video files.

**Todo List:**
1. [ ] Update `AppSidebar.tsx` to link to `/tools/speech-to-text` with active state and icon.
2. [ ] Create `ui/app/(main)/tools/speech-to-text/page.tsx` and main workspace `SpeechToTextPage.tsx`.
3. [ ] Implement `SttDropZone.tsx` supporting drag-and-drop for audio and video file formats.
4. [ ] Implement `TranscriptView.tsx` with tabs for Text, Subtitles (SRT/VTT), Segments, and Translation.
5. [ ] Implement export actions (Download `.txt`, `.srt`, `.vtt`, or translated versions).
6. [ ] Add media player component supporting synchronized audio/video playback during active session or from Db2 storage.

**Relevant Context:**
- `ui/components/layout/AppSidebar.tsx:216`
- `ui/components/explore/ExplorePage.tsx`
- `ui/components/explore/ExploreDocumentView.tsx`
- `ui/components/translate/TranslatePage.tsx`

**Status:** `[x] done`

---

### Sub-Task 5: Internationalization (i18n) & Validation

**Intent:** Ensure all UI strings and error messages are fully translated into all supported languages and that all build/lint checks pass.

**Expected Outcomes:**
- Complete translation strings added to `en.json`, `fi.json`, `sv.json`, `no.json`, `da.json`.
- `npm run i18n:check` passes with 0 missing keys.
- `npm run build` and `npm run lint` succeed without errors.

**Todo List:**
1. [ ] Add all `stt.*` translation keys to `ui/messages/en.json`.
2. [ ] Add complete translations to `ui/messages/fi.json`, `ui/messages/sv.json`, `ui/messages/no.json`, and `ui/messages/da.json`.
3. [ ] Run `npm run i18n:check` in `ui/` to confirm key parity across all locales.
4. [ ] Run `npm run build` and `npm run lint` in `ui/`.

**Relevant Context:**
- `AGENTS.md`
- `ui/messages/`
- `ui/i18n/config.ts`

**Status:** `[x] done`
