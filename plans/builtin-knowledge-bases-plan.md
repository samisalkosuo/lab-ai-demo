# Built-in knowledge bases on an empty database — plan

## Top-Level Overview

**Problem.** After a fresh OpenShift deploy with an empty Db2, the System page shows `Failed to load knowledge bases: 502` and the sidebar lists no knowledge bases.

**Confirmed root cause (from `oc logs` on the ingestion pod, namespace `aidemo`).**
- At ingestion startup Db2 was not yet accepting connections. [`SchemaInit.initSchema()`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java:50) logged `Failed to initialize Db2 schema (DB might not be reachable yet)` with `Connection refused` to `db2server:50000` (SQLSTATE 08001).
- Schema init runs **once** at startup and is never retried. No tables were created, including `DOCUMENT_CHUNKS`, `KNOWLEDGE_BASES` and all `DOC_*` and `EXPLORE_*` tables.
- Later calls failed with `"DB2INST1.KNOWLEDGE_BASES" is an undefined name` and `"DB2INST1.DOCUMENT_CHUNKS" is an undefined name` (SQLCODE -204, SQLSTATE 42704). [`KnowledgeBasesResource`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/KnowledgeBasesResource.java:89) returned 500, and the UI BFF route [`ui/app/api/knowledge-bases/route.ts`](ui/app/api/knowledge-bases/route.ts) turned that into 502.
- "Database: ok" on the System page only means Db2 accepts a connection ([`HealthResource`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/HealthResource.java:47) calls `Db2Store.ping()`). It says nothing about the schema.
- **Confirmed by restart.** `oc rollout restart deployment/ingestion-openliberty -n aidemo` with Db2 already up created the schema. `GET /knowledge-bases` then returned the 5 built-ins with `document_count: 0`. No code change was needed for that, so the fix is about startup ordering and retry.

**Decision (confirmed with user).** Backend only. No UI fallback, so real backend errors stay visible. Built-in KBs must be returned with `document_count = 0` on an empty DB. That also fills the sidebar. The fix must prevent this startup race from recurring, so the whole schema is retried, not only the KB table.

**Approach.**
1. `SchemaInit` tracks whether the schema is fully ready. It can be re-run safely (every step is already idempotent), retries in the background until Db2 is reachable, and runs the KB table and seed first with each step isolated.
2. `Db2Store` ensures the schema before use, in one central place, so any request after Db2 comes up self-heals without a pod restart. This also covers every other feature (documents, ingest, explore, transcripts), not only KBs.
3. The KB document count is computed so a missing `DOCUMENT_CHUNKS` can never hide the KB list.

**Non-goals.** No UI changes, so no i18n changes. No change to seed data, KB schema or API response shape. No change to the Kubernetes manifests (the app should tolerate a late Db2 on its own).

---

## Sub-task 1 — SchemaInit: ready flag, isolated steps, background retry

**Intent.** Schema setup must complete eventually, whenever Db2 becomes reachable, and one failing step must not block the others (especially `KNOWLEDGE_BASES` + seed).

**Expected Outcomes**
- If Db2 refuses connections at startup, `SchemaInit` keeps retrying in the background. When Db2 is up, all tables are created and the 5 built-in KBs are seeded, with no pod restart.
- If a single step fails, a WARNING names the step, the other steps still run, and the whole schema is retried later.
- `ensureSchema()` is cheap when the schema is ready (a volatile flag check).

**Todo List**
1. Add a `volatile boolean schemaReady` and a public `ensureSchema()` (synchronized). If ready, return immediately. If not, and the last attempt was less than a few seconds ago, return (throttle, so request threads don't hammer Db2). Otherwise run `initSchema()`.
2. Change `initSchema()` so that:
   - `ensureKnowledgeBasesTable` + `seedKnowledgeBases` run first, since they depend on no other table.
   - Every other step runs through a small helper that catches `SQLException`, logs a WARNING with the step name and records failure. Steps that depend on others are skipped when their prerequisite failed: the CATEGORY index needs the CATEGORY columns, `INSERT_CHUNK` needs `DOCUMENT_CHUNKS`, and `VIEW_ALL_DOCUMENTS` needs the `DOC_*` tables.
   - `schemaReady` is set to true only when every step succeeded. A connection failure leaves it false.
3. Start a background retry at startup. Use a single daemon `ScheduledExecutorService` (or a managed one if Liberty already provides it) that calls `ensureSchema()` every ~10 s until `schemaReady`, then stops. Shut it down in `@PreDestroy`.
4. Keep the existing startup trigger (`@Observes @Initialized(ApplicationScoped.class)`). It should call the same path and start the retry if not ready.
5. Make sure all logging stays at the existing levels (INFO for progress, WARNING for failures).

**Relevant Context**
- [`SchemaInit.java`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java) — `init` observer (41), `initSchema()` (50-80), `ensureKnowledgeBasesTable` (489), `seedKnowledgeBases` (575). Every `ensure*` step is already idempotent via `tableExists` or `CREATE OR REPLACE` or `MERGE`.
- Liberty console only shows AUDIT and above by default. INFO lines from init do not appear in `oc logs`. Warnings do.

**Status** — `[ ] pending`

---

## Sub-task 2 — Db2Store: ensure the schema before use, in one place

**Intent.** Startup retry can lag by seconds. A request arriving in that window, or after a later Db2 restart on non-persistent storage, must not fail with -204 when init could fix it.

**Expected Outcomes**
- Any `Db2Store` call made while the schema is not ready triggers (throttled) `ensureSchema()` first.
- After Db2 becomes reachable, the first KB list call returns the 5 built-ins, with no pod restart.
- Other SQL errors are not swallowed. They still surface as 500 from the resources.

**Todo List**
1. Inject `SchemaInit` into `Db2Store`. Check there is no CDI cycle (`SchemaInit` injects only `AppConfig`).
2. Add a private `connection()` helper in `Db2Store`: call `schemaInit.ensureSchema()` (no-op when ready, never throws), then return `ds.getConnection()`.
3. Replace the `ds.getConnection()` call sites in `Db2Store` with `connection()`. There are about 58 and the change is mechanical. Leave `ping()` (line 187) alone, so the health check still reports real connectivity.
4. Check `Db2TransferCli` and any other class that uses the datasource directly. The grep found only `SchemaInit` and `Db2Store`, so nothing else needs the change.

**Relevant Context**
- [`Db2Store.java`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java) — `@Resource ds` and `@Inject` fields (166-169), `ping()` (187), `listKnowledgeBases` (526), `getKnowledgeBase` (563).
- [`KnowledgeBasesResource.java`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/KnowledgeBasesResource.java) — GET list (89-100), GET by id (165-182), POST create. They need no change.

**Status** — `[ ] pending`

---

## Sub-task 3 — Document count must not break the KB list

**Intent.** The per-KB count needs `DOCUMENT_CHUNKS`. If that table is missing or its JSON query fails, the KB list must still return all KBs with count 0.

**Expected Outcomes**
- With an empty DB the list returns the 5 built-ins with `document_count: 0`, `is_seeded: true`.
- With real data the counts are identical to today's.

**Todo List**
1. Split the count out of the main KB query. Select the KBs from `KNOWLEDGE_BASES` alone, then run the count query on `DOCUMENT_CHUNKS` separately. If only the count query throws `SQLException`, log a WARNING and use 0.
2. Keep the user filter, the ordering (`IS_SEEDED DESC, NAME ASC`) and the JSON field names unchanged.
3. Apply the same change to `getKnowledgeBase(id)`.
4. [`mapKnowledgeBase`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java:481) already tolerates a missing `DOCUMENT_COUNT` column.

**Relevant Context**
- [`Db2Store.java`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java) lines 481-600.
- Count logic today: `JSON_VALUE(METADATA,'$.category')`, `COUNT(DISTINCT DOCUMENT_ID)`, joined on `STORED_CATEGORY`.
- [`KnowledgeBaseRecord.java`](ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/KnowledgeBaseRecord.java) does not change.

**Status** — `[ ] pending`

---

## Sub-task 4 — Verify, including reproducing the race

**Intent.** Prove the race is fixed. The restart check already done does not reproduce it.

**Expected Outcomes**
- Existing backend tests pass, and new tests cover the retry and ready-flag logic where a test harness exists.
- With Db2 down at ingestion startup and brought up afterwards, the 5 KBs appear with no ingestion restart.

**Todo List**
1. Check `ingestion-openliberty/src/test` for existing tests on `SchemaInit` and `Db2Store`. Extend them, and add tests only where a harness exists.
2. Build and run the ingestion-openliberty tests (Maven).
3. Rebuild and redeploy the ingestion image to OpenShift (namespace `aidemo`, build `ingestion-openliberty`).
4. Reproduce the race. Check first whether the Db2 pod uses persistent storage (`oc get pvc -n aidemo`). The cluster currently holds only seeded schema and no documents. Then scale `db2server` to 0, restart `ingestion-openliberty`, wait until it is ready, scale `db2server` back to 1, and wait for Db2 to accept connections.
5. Without restarting ingestion, call `GET /knowledge-bases` (via `oc exec ... curl`). It must return the 5 built-ins with `document_count: 0` once Db2 is up. Open the System page and the sidebar to confirm the 502 is gone.
6. Check the pod logs for the per-step warnings and the final result.
7. No UI file is changed. If one ends up changed, `npm run i18n:check`, `npm run build` and `npm run lint` in `ui/` must pass (AGENTS.md).

**Relevant Context**
- [`kubernetes/workload.yaml`](kubernetes/workload.yaml) — ingestion-openliberty on port 9080. The probe is a `tcpSocket`, so pod readiness says nothing about Db2.
- `ui/lib/config.ts` — `INGESTION_API_URL` is `http://ingestion-openliberty:9080` on OpenShift.

**Status** — `[ ] pending`

---

## Open risks
- A deploy ordering fix (for example an init container that waits for Db2) is not in scope. The app-level retry removes the dependency on ordering.
- If Db2 accepts connections but rejects the DDL (permissions, schema, vector support), the schema never becomes ready. The retry keeps logging a warning per failing step, and requests still return 500. That is intended, since errors stay visible. Throttling prevents log or connection flooding.
