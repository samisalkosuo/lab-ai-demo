package lab.aidemo.ingestion.db;

import lab.aidemo.ingestion.config.AppConfig;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import jakarta.annotation.Resource;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.context.Initialized;
import jakarta.enterprise.event.Observes;
import jakarta.inject.Inject;
import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Initializes the Db2 database schema (table, index, stored procedure) on startup if absent.
 *
 * <p>Db2 may not accept connections yet when this service starts (for example on a fresh
 * OpenShift deployment). The schema is therefore tracked with a ready flag: until every step has
 * succeeded, {@link #ensureSchema()} re-runs the (idempotent) initialization, both from a
 * background retry task and on demand from {@link Db2Store}.
 */
@ApplicationScoped
public class SchemaInit {

    private static final Logger LOG = Logger.getLogger(SchemaInit.class.getName());

    /** Minimum time between two on-demand initialization attempts. */
    private static final long ATTEMPT_THROTTLE_MS = 5_000;

    /** Interval of the background retry task. */
    private static final long RETRY_INTERVAL_SECONDS = 10;

    @Resource(lookup = "jdbc/ingestion")
    private DataSource ds;

    @Inject
    private AppConfig config;

    private volatile boolean schemaReady;
    private volatile long lastAttemptMillis;
    private ScheduledExecutorService retryExecutor;

    private int getEmbeddingDimension() {
        return (config != null) ? config.getEmbeddingDimension() : 4096;
    }

    /** One schema step that needs a connection. */
    @FunctionalInterface
    private interface Step {
        void run(Connection conn) throws SQLException;
    }

    /**
     * Eager startup trigger using CDI event observer or @PostConstruct.
     */
    public void init(@Observes @Initialized(ApplicationScoped.class) Object init) {
        initSchema();
        if (!schemaReady) {
            startBackgroundRetry();
        }
    }

    @PostConstruct
    public void postConstruct() {
        // Fallback for eager container startup
    }

    @PreDestroy
    public synchronized void shutdown() {
        if (retryExecutor != null) {
            retryExecutor.shutdownNow();
            retryExecutor = null;
        }
    }

    /**
     * Makes sure the schema is initialized. Cheap when the schema is ready. Otherwise re-runs
     * the initialization, at most once per {@link #ATTEMPT_THROTTLE_MS}. Never throws.
     */
    public void ensureSchema() {
        if (schemaReady) {
            return;
        }
        synchronized (this) {
            if (schemaReady || System.currentTimeMillis() - lastAttemptMillis < ATTEMPT_THROTTLE_MS) {
                return;
            }
            try {
                initSchema();
            } catch (RuntimeException e) {
                LOG.log(Level.WARNING, "Db2 schema initialization failed unexpectedly: " + e.getMessage(), e);
            }
        }
    }

    private synchronized void startBackgroundRetry() {
        if (retryExecutor != null) {
            return;
        }
        LOG.warning("Db2 schema is not ready; retrying every " + RETRY_INTERVAL_SECONDS + "s in the background.");
        retryExecutor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "db2-schema-retry");
            t.setDaemon(true);
            return t;
        });
        retryExecutor.scheduleWithFixedDelay(() -> {
            try {
                ensureSchema();
                if (schemaReady) {
                    stopBackgroundRetry();
                }
            } catch (RuntimeException e) {
                LOG.log(Level.WARNING, "Db2 schema retry failed: " + e.getMessage(), e);
            }
        }, RETRY_INTERVAL_SECONDS, RETRY_INTERVAL_SECONDS, TimeUnit.SECONDS);
    }

    private synchronized void stopBackgroundRetry() {
        if (retryExecutor != null) {
            retryExecutor.shutdown();
            retryExecutor = null;
        }
    }

    public synchronized void initSchema() {
        lastAttemptMillis = System.currentTimeMillis();
        LOG.info("Checking and initializing Db2 schema...");
        if (ds == null) {
            LOG.warning("DataSource jdbc/ingestion is not available. Skipping schema init.");
            return;
        }

        try (Connection conn = ds.getConnection()) {
            // Knowledge bases first: they depend on no other table, and the built-in ones must
            // exist even if an unrelated step below fails.
            boolean ok = runStep(conn, "ensureKnowledgeBasesTable", this::ensureKnowledgeBasesTable)
                    && runStep(conn, "seedKnowledgeBases", this::seedKnowledgeBases);

            // DOCUMENT_CHUNKS and what depends on it (short-circuits on the first failure).
            boolean chunksOk = runStep(conn, "ensureTable", this::ensureTable)
                    && runStep(conn, "ensureIndex", this::ensureIndex)
                    && runStep(conn, "ensureCategoryFilenameColumns", this::ensureCategoryFilenameColumns)
                    && runStep(conn, "ensureCategoryIndex", this::ensureCategoryIndex)
                    && runStep(conn, "ensureProcedure", this::ensureProcedure);

            // Independent document tables: one failure must not skip the others (& does not short-circuit).
            boolean docTablesOk = runStep(conn, "ensureDocumentFilesTable", this::ensureDocumentFilesTable);
            docTablesOk &= runStep(conn, "ensureGenericTable", this::ensureGenericTable);
            docTablesOk &= runStep(conn, "ensureBuildingInspectionTable", this::ensureBuildingInspectionTable);
            docTablesOk &= runStep(conn, "ensureDoctorVisitTable", this::ensureDoctorVisitTable);
            docTablesOk &= runStep(conn, "ensureProjectUpdateTable", this::ensureProjectUpdateTable);
            docTablesOk &= runStep(conn, "ensureSocialServicesVisitTable", this::ensureSocialServicesVisitTable);
            docTablesOk &= runStep(conn, "ensureTrafficIncidentTable", this::ensureTrafficIncidentTable);
            docTablesOk &= runStep(conn, "ensureDocCustomTable", this::ensureDocCustomTable);

            // The view reads from the DOC_* tables.
            boolean viewOk = docTablesOk && runStep(conn, "ensureAllDocumentsView", this::ensureAllDocumentsView);

            boolean exploreOk = runStep(conn, "ensureExploreTables", this::ensureExploreTables);
            boolean transcriptsOk = runStep(conn, "ensureTranscriptTables", this::ensureTranscriptTables);

            schemaReady = ok && chunksOk && docTablesOk && viewOk && exploreOk && transcriptsOk;
            if (schemaReady) {
                LOG.info("Db2 schema initialization complete.");
            } else {
                LOG.warning("Db2 schema initialization incomplete; it will be retried.");
            }
        } catch (SQLException e) {
            LOG.warning("Failed to initialize Db2 schema (DB might not be reachable yet): " + e.getMessage());
        }
    }

    private boolean runStep(Connection conn, String name, Step step) {
        try {
            step.run(conn);
            return true;
        } catch (SQLException e) {
            LOG.log(Level.WARNING, "Db2 schema step " + name + " failed: " + e.getMessage(), e);
            return false;
        }
    }

    private void ensureTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOCUMENT_CHUNKS")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOCUMENT_CHUNKS table (vector dimension " + dim + ")...");
            String createTableSql = """
                CREATE TABLE DOCUMENT_CHUNKS (
                    ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_ID VARCHAR(36) NOT NULL,
                    CONTENT CLOB(1M) NOT NULL,
                    EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    METADATA CLOB(64K) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(createTableSql);
            }
            LOG.info("DOCUMENT_CHUNKS table created successfully.");
        } else {
            LOG.info("DOCUMENT_CHUNKS table already exists.");
        }
    }

    private void ensureIndex(Connection conn) throws SQLException {
        DatabaseMetaData meta = conn.getMetaData();
        String currentSchema = conn.getSchema();
        boolean indexExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, currentSchema, "DOCUMENT_CHUNKS", false, false)) {
            while (rs.next()) {
                String indexName = rs.getString("INDEX_NAME");
                if ("DOCUMENT_CHUNKS_DOCUMENT_ID_IDX".equalsIgnoreCase(indexName)) {
                    indexExists = true;
                    break;
                }
            }
        }
        if (!indexExists) {
            LOG.info("Creating index DOCUMENT_CHUNKS_DOCUMENT_ID_IDX...");
            String createIndexSql = "CREATE INDEX DOCUMENT_CHUNKS_DOCUMENT_ID_IDX ON DOCUMENT_CHUNKS (DOCUMENT_ID)";
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(createIndexSql);
            } catch (SQLException e) {
                // Ignore if index already exists (SQLSTATE 42710)
                if (!"42710".equals(e.getSQLState())) {
                    throw e;
                }
            }
            LOG.info("Index DOCUMENT_CHUNKS_DOCUMENT_ID_IDX created successfully.");
        } else {
            LOG.info("Index DOCUMENT_CHUNKS_DOCUMENT_ID_IDX already exists.");
        }
    }

    private void ensureCategoryFilenameColumns(Connection conn) throws SQLException {
        DatabaseMetaData meta = conn.getMetaData();
        String currentSchema = conn.getSchema();
        boolean categoryExists = false;
        boolean filenameExists = false;
        try (ResultSet rs = meta.getColumns(null, currentSchema, "DOCUMENT_CHUNKS", null)) {
            while (rs.next()) {
                String col = rs.getString("COLUMN_NAME");
                if ("CATEGORY".equalsIgnoreCase(col)) {
                    categoryExists = true;
                } else if ("FILENAME".equalsIgnoreCase(col)) {
                    filenameExists = true;
                }
            }
        }
        if (!categoryExists) {
            LOG.info("Adding CATEGORY column to DOCUMENT_CHUNKS...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("ALTER TABLE DOCUMENT_CHUNKS ADD COLUMN CATEGORY VARCHAR(128)");
            }
            LOG.info("CATEGORY column added.");
        } else {
            LOG.info("CATEGORY column already exists on DOCUMENT_CHUNKS.");
        }
        if (!filenameExists) {
            LOG.info("Adding FILENAME column to DOCUMENT_CHUNKS...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("ALTER TABLE DOCUMENT_CHUNKS ADD COLUMN FILENAME VARCHAR(512)");
            }
            LOG.info("FILENAME column added.");
        } else {
            LOG.info("FILENAME column already exists on DOCUMENT_CHUNKS.");
        }
        LOG.info("Backfilling CATEGORY and FILENAME from METADATA JSON...");
        try (Statement stmt = conn.createStatement()) {
            stmt.execute("""
                UPDATE DOCUMENT_CHUNKS
                SET CATEGORY = JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)),
                    FILENAME = JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512))
                WHERE CATEGORY IS NULL
                """);
        }
        LOG.info("Backfill complete.");
    }

    private void ensureCategoryIndex(Connection conn) throws SQLException {
        DatabaseMetaData meta = conn.getMetaData();
        String currentSchema = conn.getSchema();
        boolean indexExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, currentSchema, "DOCUMENT_CHUNKS", false, false)) {
            while (rs.next()) {
                String indexName = rs.getString("INDEX_NAME");
                if ("DOCUMENT_CHUNKS_CATEGORY_IDX".equalsIgnoreCase(indexName)) {
                    indexExists = true;
                    break;
                }
            }
        }
        if (!indexExists) {
            LOG.info("Creating index DOCUMENT_CHUNKS_CATEGORY_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX DOCUMENT_CHUNKS_CATEGORY_IDX ON DOCUMENT_CHUNKS (CATEGORY)");
            } catch (SQLException e) {
                // Ignore if index already exists (SQLSTATE 42710)
                if (!"42710".equals(e.getSQLState())) {
                    throw e;
                }
            }
            LOG.info("Index DOCUMENT_CHUNKS_CATEGORY_IDX created successfully.");
        } else {
            LOG.info("Index DOCUMENT_CHUNKS_CATEGORY_IDX already exists.");
        }
    }

    private void ensureProcedure(Connection conn) throws SQLException {
        int dim = getEmbeddingDimension();
        LOG.info("Ensuring stored procedure INSERT_CHUNK exists (vector dimension " + dim + ")...");
        String createProcSql = """
            CREATE OR REPLACE PROCEDURE INSERT_CHUNK (
                IN p_id VARCHAR(36),
                IN p_doc_id VARCHAR(36),
                IN p_content CLOB(1M),
                IN p_embedding CLOB(64K),
                IN p_metadata CLOB(64K),
                IN p_category VARCHAR(128),
                IN p_filename VARCHAR(512)
            )
            LANGUAGE SQL
            BEGIN
                INSERT INTO DOCUMENT_CHUNKS (ID, DOCUMENT_ID, CONTENT, EMBEDDING, METADATA, CATEGORY, FILENAME)
                VALUES (p_id, p_doc_id, p_content, VECTOR(p_embedding, %d, FLOAT32), p_metadata, p_category, p_filename);
            END
            """.formatted(dim);
        try (Statement stmt = conn.createStatement()) {
            stmt.execute(createProcSql);
            LOG.info("Stored procedure INSERT_CHUNK created/updated successfully.");
        }
    }

    private boolean tableExists(Connection conn, String tableName) throws SQLException {
        DatabaseMetaData meta = conn.getMetaData();
        String currentSchema = conn.getSchema();
        try (ResultSet rs = meta.getTables(null, currentSchema, tableName.toUpperCase(), new String[]{"TABLE", "VIEW"})) {
            if (rs.next()) {
                return true;
            }
        }
        // Fallback with null schema if schema name case sensitivity differed
        try (ResultSet rs = meta.getTables(null, null, tableName.toUpperCase(), new String[]{"TABLE", "VIEW"})) {
            return rs.next();
        }
    }

    private void ensureDocumentFilesTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOCUMENT_FILES")) {
            LOG.info("Creating DOCUMENT_FILES table...");
            String sql = """
                CREATE TABLE DOCUMENT_FILES (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    FILENAME VARCHAR(512) NOT NULL,
                    MIME_TYPE VARCHAR(128),
                    FILE_SIZE BIGINT NOT NULL,
                    CONTENT BLOB(100M) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOCUMENT_FILES table created successfully.");
        }
    }

    private void ensureGenericTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_GENERIC")) {
            LOG.info("Creating DOC_GENERIC table...");
            String sql = """
                CREATE TABLE DOC_GENERIC (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    CATEGORY VARCHAR(128),
                    METADATA CLOB(64K),
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_GENERIC table created successfully.");
        }
    }

    private void ensureBuildingInspectionTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_BUILDING_INSPECTION")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_BUILDING_INSPECTION table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_BUILDING_INSPECTION (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    INSPECTION_DATE VARCHAR(32),
                    COUNTRY VARCHAR(128),
                    MUNICIPALITY VARCHAR(128),
                    ADDRESS VARCHAR(512),
                    INSPECTOR_NAME VARCHAR(128),
                    BUILDING_TYPE VARCHAR(128),
                    CONSTRUCTION_YEAR INT,
                    NUMBER_OF_FLOORS INT,
                    PRIMARY_MATERIALS VARCHAR(512),
                    TITLE VARCHAR(512),
                    SUMMARY VARCHAR(1024),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_BUILDING_INSPECTION table created successfully.");
        }
    }

    private void ensureDoctorVisitTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_DOCTOR_VISIT")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_DOCTOR_VISIT table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_DOCTOR_VISIT (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    VISIT_DATE VARCHAR(32),
                    LOCATION VARCHAR(256),
                    PATIENT_AGE INT,
                    PATIENT_GENDER VARCHAR(32),
                    SEVERITY_LEVEL VARCHAR(64),
                    TITLE VARCHAR(512),
                    SUMMARY VARCHAR(1024),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_DOCTOR_VISIT table created successfully.");
        }
    }

    private void ensureProjectUpdateTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_PROJECT_UPDATE")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_PROJECT_UPDATE table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_PROJECT_UPDATE (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    PROJECT_TITLE VARCHAR(512),
                    COMPANY_NAME VARCHAR(256),
                    REPORT_DATE VARCHAR(32),
                    REPORTING_PERIOD VARCHAR(64),
                    QUARTER VARCHAR(32),
                    PROJECT_MANAGER VARCHAR(128),
                    PERCENTAGE_COMPLETE INT,
                    TITLE VARCHAR(512),
                    SUMMARY VARCHAR(1024),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_PROJECT_UPDATE table created successfully.");
        }
    }

    private void ensureSocialServicesVisitTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_SOCIAL_SERVICES_VISIT")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_SOCIAL_SERVICES_VISIT table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_SOCIAL_SERVICES_VISIT (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    VISIT_DATE VARCHAR(32),
                    LOCATION VARCHAR(256),
                    ADDRESS VARCHAR(512),
                    VISIT_TYPE VARCHAR(128),
                    CLIENT_NAME VARCHAR(128),
                    CASE_SEVERITY VARCHAR(64),
                    NEXT_FOLLOW_UP_DATE VARCHAR(32),
                    TITLE VARCHAR(512),
                    SUMMARY VARCHAR(1024),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_SOCIAL_SERVICES_VISIT table created successfully.");
        }
    }

    private void ensureTrafficIncidentTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_TRAFFIC_INCIDENT")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_TRAFFIC_INCIDENT table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_TRAFFIC_INCIDENT (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    INCIDENT_DATE VARCHAR(32),
                    INCIDENT_TIME VARCHAR(32),
                    LOCATION VARCHAR(256),
                    MUNICIPALITY VARCHAR(128),
                    INCIDENT_NUMBER VARCHAR(128),
                    INCIDENT_TYPE VARCHAR(128),
                    REPORTING_OFFICER VARCHAR(128),
                    NUMBER_OF_VEHICLES INT,
                    WEATHER_CONDITIONS VARCHAR(512),
                    ROAD_CONDITIONS VARCHAR(512),
                    TITLE VARCHAR(512),
                    SUMMARY VARCHAR(1024),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_TRAFFIC_INCIDENT table created successfully.");
        }
    }

    private void ensureDocCustomTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "DOC_CUSTOM")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating DOC_CUSTOM table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE DOC_CUSTOM (
                    DOCUMENT_ID        VARCHAR(36)    NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME      VARCHAR(256)   NOT NULL,
                    KNOWLEDGE_BASE_ID  VARCHAR(64)    NOT NULL,
                    TITLE              VARCHAR(512),
                    SUMMARY            VARCHAR(1024),
                    LANGUAGE           VARCHAR(16),
                    CONTENT_DATE       VARCHAR(32),
                    END_DATE           VARCHAR(32),
                    DOCUMENT_TYPE      VARCHAR(128),
                    AUTHOR_NAMES       VARCHAR(512),
                    ORGANIZATIONS      VARCHAR(512),
                    LOCATION           VARCHAR(256),
                    REFERENCE_NUMBER   VARCHAR(128),
                    KEYWORDS           VARCHAR(1024),
                    PERSONS_MENTIONED  VARCHAR(512),
                    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    CREATED_AT         TIMESTAMP      NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("DOC_CUSTOM table created successfully.");
        } else {
            LOG.info("DOC_CUSTOM table already exists.");
        }

        // Index on KNOWLEDGE_BASE_ID
        DatabaseMetaData meta = conn.getMetaData();
        String schema = conn.getSchema();
        boolean kbIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "DOC_CUSTOM", false, false)) {
            while (rs.next()) {
                String name = rs.getString("INDEX_NAME");
                if ("DOC_CUSTOM_KB_IDX".equalsIgnoreCase(name)) {
                    kbIdxExists = true;
                    break;
                }
            }
        }
        if (!kbIdxExists) {
            LOG.info("Creating index DOC_CUSTOM_KB_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX DOC_CUSTOM_KB_IDX ON DOC_CUSTOM (KNOWLEDGE_BASE_ID)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index DOC_CUSTOM_KB_IDX created successfully.");
        } else {
            LOG.info("Index DOC_CUSTOM_KB_IDX already exists.");
        }
    }

    private void ensureKnowledgeBasesTable(Connection conn) throws SQLException {
        if (!tableExists(conn, "KNOWLEDGE_BASES")) {
            LOG.info("Creating KNOWLEDGE_BASES table...");
            String sql = """
                CREATE TABLE KNOWLEDGE_BASES (
                    ID               VARCHAR(64)   NOT NULL PRIMARY KEY,
                    SLUG             VARCHAR(64)   NOT NULL,
                    NAME             VARCHAR(256)  NOT NULL,
                    DESCRIPTION      VARCHAR(1024),
                    STORED_CATEGORY  VARCHAR(64)   NOT NULL,
                    ICON             VARCHAR(64)   DEFAULT 'FolderKanban',
                    IS_SEEDED        SMALLINT      NOT NULL DEFAULT 0,
                    IS_SHARED        SMALLINT      NOT NULL DEFAULT 0,
                    CREATED_BY       VARCHAR(128),
                    CREATED_AT       TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("KNOWLEDGE_BASES table created successfully.");
        } else {
            LOG.info("KNOWLEDGE_BASES table already exists.");
        }

        // Check for missing columns in existing table (migration)
        DatabaseMetaData meta = conn.getMetaData();
        String schema = conn.getSchema();
        boolean hasIsShared = false;
        boolean hasCreatedBy = false;
        try (ResultSet rs = meta.getColumns(null, schema, "KNOWLEDGE_BASES", "%")) {
            while (rs.next()) {
                String col = rs.getString("COLUMN_NAME");
                if ("IS_SHARED".equalsIgnoreCase(col))  hasIsShared  = true;
                if ("CREATED_BY".equalsIgnoreCase(col)) hasCreatedBy = true;
            }
        }
        if (!hasIsShared) {
            LOG.info("Adding IS_SHARED column to KNOWLEDGE_BASES...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("ALTER TABLE KNOWLEDGE_BASES ADD COLUMN IS_SHARED SMALLINT NOT NULL DEFAULT 0");
            }
            LOG.info("Column IS_SHARED added to KNOWLEDGE_BASES.");
        }
        if (!hasCreatedBy) {
            LOG.info("Adding CREATED_BY column to KNOWLEDGE_BASES...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("ALTER TABLE KNOWLEDGE_BASES ADD COLUMN CREATED_BY VARCHAR(128)");
            }
            LOG.info("Column CREATED_BY added to KNOWLEDGE_BASES.");
        }

        // Unique index on SLUG
        boolean slugIdxExists = false;
        boolean catIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "KNOWLEDGE_BASES", false, false)) {
            while (rs.next()) {
                String name = rs.getString("INDEX_NAME");
                if ("KNOWLEDGE_BASES_SLUG_UNQ".equalsIgnoreCase(name))       slugIdxExists = true;
                if ("KNOWLEDGE_BASES_CATEGORY_UNQ".equalsIgnoreCase(name))   catIdxExists  = true;
            }
        }
        if (!slugIdxExists) {
            LOG.info("Creating unique index KNOWLEDGE_BASES_SLUG_UNQ...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE UNIQUE INDEX KNOWLEDGE_BASES_SLUG_UNQ ON KNOWLEDGE_BASES (SLUG)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index KNOWLEDGE_BASES_SLUG_UNQ created successfully.");
        } else {
            LOG.info("Index KNOWLEDGE_BASES_SLUG_UNQ already exists.");
        }
        if (!catIdxExists) {
            LOG.info("Creating unique index KNOWLEDGE_BASES_CATEGORY_UNQ...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE UNIQUE INDEX KNOWLEDGE_BASES_CATEGORY_UNQ ON KNOWLEDGE_BASES (STORED_CATEGORY)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index KNOWLEDGE_BASES_CATEGORY_UNQ created successfully.");
        } else {
            LOG.info("Index KNOWLEDGE_BASES_CATEGORY_UNQ already exists.");
        }
    }

    private void seedKnowledgeBases(Connection conn) throws SQLException {
        LOG.info("Seeding predefined KNOWLEDGE_BASES rows (idempotent)...");
        String sql = """
            MERGE INTO KNOWLEDGE_BASES AS t
            USING (VALUES
                ('building-inspection',    'building-inspection',    'Building Inspections',    NULL, 'building_inspection',    'Building2',    1, 1, 'system'),
                ('doctor-visit',           'doctor-visit',           'Doctor Visits',           NULL, 'doctor_visit',           'Stethoscope',  1, 1, 'system'),
                ('project-update',         'project-update',         'Project Updates',         NULL, 'project_update',         'FolderKanban', 1, 1, 'system'),
                ('social-services-visit',  'social-services-visit',  'Social Services Visits',  NULL, 'social_services_visit',  'Users',        1, 1, 'system'),
                ('traffic-incident',       'traffic-incident',       'Traffic Incidents',       NULL, 'traffic_incident',       'Car',          1, 1, 'system')
            ) AS s(ID, SLUG, NAME, DESCRIPTION, STORED_CATEGORY, ICON, IS_SEEDED, IS_SHARED, CREATED_BY)
            ON t.ID = s.ID
            WHEN MATCHED THEN
                UPDATE SET t.IS_SHARED = s.IS_SHARED, t.CREATED_BY = s.CREATED_BY
            WHEN NOT MATCHED THEN
                INSERT (ID, SLUG, NAME, DESCRIPTION, STORED_CATEGORY, ICON, IS_SEEDED, IS_SHARED, CREATED_BY)
                VALUES (s.ID, s.SLUG, s.NAME, s.DESCRIPTION, s.STORED_CATEGORY, s.ICON, s.IS_SEEDED, s.IS_SHARED, s.CREATED_BY)
            """;
        try (Statement stmt = conn.createStatement()) {
            stmt.execute(sql);
        }
        LOG.info("Predefined KNOWLEDGE_BASES rows seeded successfully.");
    }

    /**
     * Creates the Explore Document tables (EXPLORE_DOCUMENTS, EXPLORE_CHUNKS) and their indexes.
     * Independent of DOC_GENERIC and the generic ingest path.
     */
    private void ensureExploreTables(Connection conn) throws SQLException {
        if (!tableExists(conn, "EXPLORE_DOCUMENTS")) {
            LOG.info("Creating EXPLORE_DOCUMENTS table...");
            String sql = """
                CREATE TABLE EXPLORE_DOCUMENTS (
                    DOCUMENT_ID     VARCHAR(36)   NOT NULL PRIMARY KEY,
                    OWNER           VARCHAR(128)  NOT NULL,
                    CONTENT_HASH    VARCHAR(64)   NOT NULL,
                    FILENAME        VARCHAR(512)  NOT NULL,
                    MIME_TYPE       VARCHAR(128),
                    FILE_SIZE       BIGINT        NOT NULL,
                    PAGE_COUNT      INTEGER,
                    ORIGINAL_FILE   BLOB(100M)    NOT NULL,
                    MARKDOWN        CLOB(50M)     NOT NULL,
                    LANGUAGE        VARCHAR(16),
                    CHUNK_COUNT     INTEGER       NOT NULL DEFAULT 0,
                    EMBEDDING_MODEL VARCHAR(256),
                    EMBEDDING_DIM   INTEGER,
                    CREATED_AT      TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP,
                    LAST_OPENED_AT  TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("EXPLORE_DOCUMENTS table created successfully.");
        } else {
            LOG.info("EXPLORE_DOCUMENTS table already exists.");
        }

        if (!tableExists(conn, "EXPLORE_CHUNKS")) {
            int dim = getEmbeddingDimension();
            LOG.info("Creating EXPLORE_CHUNKS table (vector dimension " + dim + ")...");
            String sql = """
                CREATE TABLE EXPLORE_CHUNKS (
                    CHUNK_ID     VARCHAR(36)  NOT NULL PRIMARY KEY,
                    DOCUMENT_ID  VARCHAR(36)  NOT NULL,
                    CHUNK_INDEX  INTEGER      NOT NULL,
                    CONTENT      CLOB(1M)     NOT NULL,
                    HEADINGS     VARCHAR(2048),
                    PAGES        VARCHAR(256),
                    EMBEDDING    VECTOR(%d, FLOAT32) NOT NULL
                )
                """.formatted(dim);
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("EXPLORE_CHUNKS table created successfully.");
        } else {
            LOG.info("EXPLORE_CHUNKS table already exists.");
        }

        DatabaseMetaData meta = conn.getMetaData();
        String schema = conn.getSchema();

        boolean ownerHashIdxExists = false;
        boolean ownerIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "EXPLORE_DOCUMENTS", false, false)) {
            while (rs.next()) {
                String name = rs.getString("INDEX_NAME");
                if ("EXPLORE_DOCUMENTS_OWNER_HASH_UNQ".equalsIgnoreCase(name)) ownerHashIdxExists = true;
                if ("EXPLORE_DOCUMENTS_OWNER_IDX".equalsIgnoreCase(name))      ownerIdxExists = true;
            }
        }
        if (!ownerHashIdxExists) {
            LOG.info("Creating unique index EXPLORE_DOCUMENTS_OWNER_HASH_UNQ...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE UNIQUE INDEX EXPLORE_DOCUMENTS_OWNER_HASH_UNQ ON EXPLORE_DOCUMENTS (OWNER, CONTENT_HASH)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_DOCUMENTS_OWNER_HASH_UNQ created successfully.");
        } else {
            LOG.info("Index EXPLORE_DOCUMENTS_OWNER_HASH_UNQ already exists.");
        }
        if (!ownerIdxExists) {
            LOG.info("Creating index EXPLORE_DOCUMENTS_OWNER_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX EXPLORE_DOCUMENTS_OWNER_IDX ON EXPLORE_DOCUMENTS (OWNER, LAST_OPENED_AT)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_DOCUMENTS_OWNER_IDX created successfully.");
        } else {
            LOG.info("Index EXPLORE_DOCUMENTS_OWNER_IDX already exists.");
        }

        boolean chunkDocIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "EXPLORE_CHUNKS", false, false)) {
            while (rs.next()) {
                if ("EXPLORE_CHUNKS_DOCUMENT_ID_IDX".equalsIgnoreCase(rs.getString("INDEX_NAME"))) {
                    chunkDocIdxExists = true;
                    break;
                }
            }
        }
        if (!chunkDocIdxExists) {
            LOG.info("Creating index EXPLORE_CHUNKS_DOCUMENT_ID_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX EXPLORE_CHUNKS_DOCUMENT_ID_IDX ON EXPLORE_CHUNKS (DOCUMENT_ID)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_CHUNKS_DOCUMENT_ID_IDX created successfully.");
        } else {
            LOG.info("Index EXPLORE_CHUNKS_DOCUMENT_ID_IDX already exists.");
        }
    }

    /**
     * Creates EXPLORE_TRANSCRIPTS table and indices if they do not exist.
     */
    private void ensureTranscriptTables(Connection conn) throws SQLException {
        if (!tableExists(conn, "EXPLORE_TRANSCRIPTS")) {
            LOG.info("Creating EXPLORE_TRANSCRIPTS table...");
            String sql = """
                CREATE TABLE EXPLORE_TRANSCRIPTS (
                    TRANSCRIPT_ID    VARCHAR(36)   NOT NULL PRIMARY KEY,
                    OWNER            VARCHAR(128)  NOT NULL,
                    CONTENT_HASH     VARCHAR(64)   NOT NULL,
                    FILENAME         VARCHAR(512)  NOT NULL,
                    MIME_TYPE        VARCHAR(128),
                    FILE_SIZE        BIGINT        NOT NULL,
                    DURATION_SECONDS DOUBLE,
                    LANGUAGE         VARCHAR(16),
                    ORIGINAL_FILE    BLOB(500M),
                    TEXT             CLOB(50M)     NOT NULL,
                    SRT              CLOB(50M),
                    VTT              CLOB(50M),
                    RAW_JSON         CLOB(50M),
                    MODEL            VARCHAR(256),
                    CREATED_AT       TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP,
                    LAST_OPENED_AT   TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("EXPLORE_TRANSCRIPTS table created successfully.");
        } else {
            LOG.info("EXPLORE_TRANSCRIPTS table already exists.");
        }

        DatabaseMetaData meta = conn.getMetaData();
        String schema = conn.getSchema();

        boolean ownerHashIdxExists = false;
        boolean ownerIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "EXPLORE_TRANSCRIPTS", false, false)) {
            while (rs.next()) {
                String name = rs.getString("INDEX_NAME");
                if ("EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ".equalsIgnoreCase(name)) ownerHashIdxExists = true;
                if ("EXPLORE_TRANSCRIPTS_OWNER_IDX".equalsIgnoreCase(name))      ownerIdxExists = true;
            }
        }
        if (!ownerHashIdxExists) {
            LOG.info("Creating unique index EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE UNIQUE INDEX EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ ON EXPLORE_TRANSCRIPTS (OWNER, CONTENT_HASH)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ created successfully.");
        } else {
            LOG.info("Index EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ already exists.");
        }
        if (!ownerIdxExists) {
            LOG.info("Creating index EXPLORE_TRANSCRIPTS_OWNER_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX EXPLORE_TRANSCRIPTS_OWNER_IDX ON EXPLORE_TRANSCRIPTS (OWNER, LAST_OPENED_AT)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_TRANSCRIPTS_OWNER_IDX created successfully.");
        } else {
            LOG.info("Index EXPLORE_TRANSCRIPTS_OWNER_IDX already exists.");
        }

        if (!tableExists(conn, "EXPLORE_TRANSCRIPT_TRANSLATIONS")) {
            LOG.info("Creating EXPLORE_TRANSCRIPT_TRANSLATIONS table...");
            String sql = """
                CREATE TABLE EXPLORE_TRANSCRIPT_TRANSLATIONS (
                    TRANSLATION_ID     VARCHAR(36)   NOT NULL PRIMARY KEY,
                    TRANSCRIPT_ID      VARCHAR(36)   NOT NULL,
                    OWNER              VARCHAR(128)  NOT NULL,
                    TARGET_LANGUAGE    VARCHAR(16)   NOT NULL,
                    FORMAT             VARCHAR(16)   NOT NULL,
                    CONTENT            CLOB(50M)     NOT NULL,
                    CREATED_AT         TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP,
                    UPDATED_AT         TIMESTAMP     NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """;
            try (Statement stmt = conn.createStatement()) {
                stmt.execute(sql);
            }
            LOG.info("EXPLORE_TRANSCRIPT_TRANSLATIONS table created successfully.");
        } else {
            LOG.info("EXPLORE_TRANSCRIPT_TRANSLATIONS table already exists.");
        }

        boolean transUnqIdxExists = false;
        boolean transOwnerIdxExists = false;
        try (ResultSet rs = meta.getIndexInfo(null, schema, "EXPLORE_TRANSCRIPT_TRANSLATIONS", false, false)) {
            while (rs.next()) {
                String name = rs.getString("INDEX_NAME");
                if ("EXPLORE_TRANS_TRANS_UNQ".equalsIgnoreCase(name)) transUnqIdxExists = true;
                if ("EXPLORE_TRANS_TRANS_OWNER_IDX".equalsIgnoreCase(name)) transOwnerIdxExists = true;
            }
        }
        if (!transUnqIdxExists) {
            LOG.info("Creating unique index EXPLORE_TRANS_TRANS_UNQ...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE UNIQUE INDEX EXPLORE_TRANS_TRANS_UNQ ON EXPLORE_TRANSCRIPT_TRANSLATIONS (TRANSCRIPT_ID, TARGET_LANGUAGE, FORMAT)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_TRANS_TRANS_UNQ created successfully.");
        } else {
            LOG.info("Index EXPLORE_TRANS_TRANS_UNQ already exists.");
        }
        if (!transOwnerIdxExists) {
            LOG.info("Creating index EXPLORE_TRANS_TRANS_OWNER_IDX...");
            try (Statement stmt = conn.createStatement()) {
                stmt.execute("CREATE INDEX EXPLORE_TRANS_TRANS_OWNER_IDX ON EXPLORE_TRANSCRIPT_TRANSLATIONS (OWNER, TRANSCRIPT_ID)");
            } catch (SQLException e) {
                if (!"42710".equals(e.getSQLState())) throw e;
            }
            LOG.info("Index EXPLORE_TRANS_TRANS_OWNER_IDX created successfully.");
        } else {
            LOG.info("Index EXPLORE_TRANS_TRANS_OWNER_IDX already exists.");
        }
    }

    private void ensureAllDocumentsView(Connection conn) throws SQLException {
        String sql = """
            CREATE OR REPLACE VIEW VIEW_ALL_DOCUMENTS AS
            SELECT DOCUMENT_ID, DOCUMENT_NAME, 'building_inspection' AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_BUILDING_INSPECTION
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, 'doctor_visit' AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_DOCTOR_VISIT
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, 'project_update' AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_PROJECT_UPDATE
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, 'social_services_visit' AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_SOCIAL_SERVICES_VISIT
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, 'traffic_incident' AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_TRAFFIC_INCIDENT
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, COALESCE(CATEGORY, 'generic') AS DOC_TYPE, DOCUMENT_NAME AS TITLE, CAST('' AS VARCHAR(1024)) AS SUMMARY, CREATED_AT FROM DOC_GENERIC
            UNION ALL
            SELECT DOCUMENT_ID, DOCUMENT_NAME, KNOWLEDGE_BASE_ID AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_CUSTOM
            """;
        try (Statement stmt = conn.createStatement()) {
            stmt.execute(sql);
            LOG.info("VIEW_ALL_DOCUMENTS view ensured.");
        }
    }
}
