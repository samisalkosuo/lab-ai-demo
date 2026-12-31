package lab.aidemo.ingestion.db;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.model.BuildingInspectionMetadata;
import lab.aidemo.ingestion.model.ChunkDetail;
import lab.aidemo.ingestion.model.ChunkRecord;
import lab.aidemo.ingestion.model.ChunkSummary;
import lab.aidemo.ingestion.model.CustomDocumentMetadata;
import lab.aidemo.ingestion.model.DoctorVisitMetadata;
import lab.aidemo.ingestion.model.DocumentFile;
import lab.aidemo.ingestion.model.DocumentSummary;
import lab.aidemo.ingestion.model.ExploreChunkRecord;
import lab.aidemo.ingestion.model.ExploreChunkResult;
import lab.aidemo.ingestion.model.ExploreDocument;
import lab.aidemo.ingestion.model.GenericDocumentRecord;
import lab.aidemo.ingestion.model.KnowledgeBaseRecord;
import lab.aidemo.ingestion.model.ProjectUpdateMetadata;
import lab.aidemo.ingestion.model.SearchResultItem;
import lab.aidemo.ingestion.model.SocialServicesVisitMetadata;
import lab.aidemo.ingestion.model.TrafficIncidentMetadata;
import lab.aidemo.ingestion.model.TranscriptRecord;
import lab.aidemo.ingestion.model.TranscriptTranslationRecord;

import jakarta.annotation.Resource;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import javax.sql.DataSource;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.stream.Collectors;

/**
 * Handles all JDBC CRUD operations against the Db2 database.
 */
@ApplicationScoped
public class Db2Store {

    private static final Logger LOG = Logger.getLogger(Db2Store.class.getName());

    // -------------------------------------------------------------------------
    // Per-category filter whitelist: JSON key -> "TABLE_NAME.COLUMN_NAME"
    // Only keys listed here are accepted in the `filters` map of SemanticSearchRequest.
    // Numeric columns are cast to VARCHAR for LIKE matching.
    // -------------------------------------------------------------------------

    /** Whitelisted filter keys for each category, keyed by category name. */
    private static final Map<String, Map<String, String>> FILTER_WHITELIST;

    static {
        Map<String, Map<String, String>> w = new LinkedHashMap<>();

        w.put("building_inspection", Map.of(
                "inspection_date",    "DOC_BUILDING_INSPECTION.INSPECTION_DATE",
                "country",            "DOC_BUILDING_INSPECTION.COUNTRY",
                "municipality",       "DOC_BUILDING_INSPECTION.MUNICIPALITY",
                "address",            "DOC_BUILDING_INSPECTION.ADDRESS",
                "inspector_name",     "DOC_BUILDING_INSPECTION.INSPECTOR_NAME",
                "building_type",      "DOC_BUILDING_INSPECTION.BUILDING_TYPE",
                "construction_year",  "DOC_BUILDING_INSPECTION.CONSTRUCTION_YEAR",   // numeric → CAST
                "number_of_floors",   "DOC_BUILDING_INSPECTION.NUMBER_OF_FLOORS",    // numeric → CAST
                "primary_materials",  "DOC_BUILDING_INSPECTION.PRIMARY_MATERIALS"
        ));

        w.put("doctor_visit", Map.of(
                "visit_date",     "DOC_DOCTOR_VISIT.VISIT_DATE",
                "location",       "DOC_DOCTOR_VISIT.LOCATION",
                "patient_gender", "DOC_DOCTOR_VISIT.PATIENT_GENDER",
                "severity_level", "DOC_DOCTOR_VISIT.SEVERITY_LEVEL",
                "patient_age",    "DOC_DOCTOR_VISIT.PATIENT_AGE"                    // numeric → CAST
        ));

        w.put("project_update", Map.of(
                "report_date",      "DOC_PROJECT_UPDATE.REPORT_DATE",
                "project_title",    "DOC_PROJECT_UPDATE.PROJECT_TITLE",
                "company_name",     "DOC_PROJECT_UPDATE.COMPANY_NAME",
                "reporting_period", "DOC_PROJECT_UPDATE.REPORTING_PERIOD",
                "quarter",          "DOC_PROJECT_UPDATE.QUARTER",
                "project_manager",  "DOC_PROJECT_UPDATE.PROJECT_MANAGER"
        ));

        w.put("social_services_visit", Map.of(
                "visit_date",         "DOC_SOCIAL_SERVICES_VISIT.VISIT_DATE",
                "location",           "DOC_SOCIAL_SERVICES_VISIT.LOCATION",
                "address",            "DOC_SOCIAL_SERVICES_VISIT.ADDRESS",
                "visit_type",         "DOC_SOCIAL_SERVICES_VISIT.VISIT_TYPE",
                "client_name",        "DOC_SOCIAL_SERVICES_VISIT.CLIENT_NAME",
                "case_severity",      "DOC_SOCIAL_SERVICES_VISIT.CASE_SEVERITY"
        ));

        w.put("traffic_incident", Map.of(
                "incident_date",     "DOC_TRAFFIC_INCIDENT.INCIDENT_DATE",
                "location",          "DOC_TRAFFIC_INCIDENT.LOCATION",
                "municipality",      "DOC_TRAFFIC_INCIDENT.MUNICIPALITY",
                "incident_type",     "DOC_TRAFFIC_INCIDENT.INCIDENT_TYPE",
                "reporting_officer", "DOC_TRAFFIC_INCIDENT.REPORTING_OFFICER",
                "weather_conditions","DOC_TRAFFIC_INCIDENT.WEATHER_CONDITIONS",
                "road_conditions",   "DOC_TRAFFIC_INCIDENT.ROAD_CONDITIONS"
        ));

        w.put("custom", Map.ofEntries(
                Map.entry("content_date",       "DOC_CUSTOM.CONTENT_DATE"),
                Map.entry("end_date",           "DOC_CUSTOM.END_DATE"),
                Map.entry("document_type",      "DOC_CUSTOM.DOCUMENT_TYPE"),
                Map.entry("author_names",       "DOC_CUSTOM.AUTHOR_NAMES"),
                Map.entry("organizations",      "DOC_CUSTOM.ORGANIZATIONS"),
                Map.entry("location",           "DOC_CUSTOM.LOCATION"),
                Map.entry("reference_number",   "DOC_CUSTOM.REFERENCE_NUMBER"),
                Map.entry("keywords",           "DOC_CUSTOM.KEYWORDS"),
                Map.entry("persons_mentioned",  "DOC_CUSTOM.PERSONS_MENTIONED"),
                Map.entry("language",           "DOC_CUSTOM.LANGUAGE")
        ));

        FILTER_WHITELIST = Collections.unmodifiableMap(w);
    }

    /**
     * Returns the whitelist map for the given category, or an empty map if the category
     * is unknown. Exposed for validation in SearchResource.
     */
    public static Map<String, String> filterWhitelistFor(String category) {
        if (category == null) return Collections.emptyMap();
        return FILTER_WHITELIST.getOrDefault(category, Collections.emptyMap());
    }

    /** Column list for reading DOC_CUSTOM rows; used by {@link #mapTypedRow}. */
    private static final String CUSTOM_COLUMNS =
            "DOCUMENT_ID, DOCUMENT_NAME, KNOWLEDGE_BASE_ID, TITLE, SUMMARY, LANGUAGE, CONTENT_DATE, END_DATE, " +
            "DOCUMENT_TYPE, AUTHOR_NAMES, ORGANIZATIONS, LOCATION, REFERENCE_NUMBER, KEYWORDS, " +
            "PERSONS_MENTIONED, METADATA_EMBEDDING, CREATED_AT";

    private static final String CUSTOM_COLUMNS_NO_EMBEDDING =
            CUSTOM_COLUMNS.replace("METADATA_EMBEDDING, ", "");

    private static final String CUSTOM_BY_DOCUMENT_ID_SQL =
            "SELECT " + CUSTOM_COLUMNS + " FROM DOC_CUSTOM WHERE DOCUMENT_ID = ?";

    /** Numeric columns that need CAST(col AS VARCHAR(64)) for LIKE matching. */
    private static final Set<String> NUMERIC_FILTER_COLUMNS = Set.of(
            "DOC_BUILDING_INSPECTION.CONSTRUCTION_YEAR",
            "DOC_BUILDING_INSPECTION.NUMBER_OF_FLOORS",
            "DOC_DOCTOR_VISIT.PATIENT_AGE"
    );

    @Resource(lookup = "jdbc/ingestion")
    private DataSource ds;

    @Inject
    private AppConfig config;

    @Inject
    private SchemaInit schemaInit;

    /**
     * Opens a connection after making sure the Db2 schema exists. Db2 may have been unreachable
     * when the schema was first initialized; this retries that (cheaply, when already ready).
     */
    private Connection connection() throws SQLException {
        if (schemaInit != null) {
            schemaInit.ensureSchema();
        }
        return ds.getConnection();
    }

    private int getEmbeddingDimension() {
        return (config != null) ? config.getEmbeddingDimension() : 4096;
    }
    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * Inserts chunks for a document using the INSERT_CHUNK stored procedure.
     */
    public void insertChunks(List<ChunkRecord> chunks) throws SQLException {
        if (chunks == null || chunks.isEmpty()) {
            return;
        }

        String callSql = "{call INSERT_CHUNK(?,?,?,?,?,?,?)}";
        try (Connection conn = connection()) {
            boolean autoCommit = conn.getAutoCommit();
            conn.setAutoCommit(false);
            try (CallableStatement stmt = conn.prepareCall(callSql)) {
                for (ChunkRecord chunk : chunks) {
                    String chunkId = UUID.randomUUID().toString();
                    String embeddingJson = "[" + chunk.embedding().stream()
                            .map(Object::toString)
                            .collect(Collectors.joining(",")) + "]";

                    String metadataJson;
                    try {
                        metadataJson = objectMapper.writeValueAsString(
                                chunk.metadata() != null ? chunk.metadata() : Map.of()
                        );
                    } catch (Exception e) {
                        throw new SQLException("Failed to serialize chunk metadata to JSON", e);
                    }

                    Map<String, Object> meta = chunk.metadata();
                    String category = (meta != null && meta.get("category") instanceof String s) ? s : null;
                    String filename = (meta != null && meta.get("filename") instanceof String s) ? s : null;

                    stmt.setString(1, chunkId);
                    stmt.setString(2, chunk.documentId());
                    stmt.setString(3, chunk.content());
                    stmt.setString(4, embeddingJson);
                    stmt.setString(5, metadataJson);
                    stmt.setString(6, category);
                    stmt.setString(7, filename);
                    stmt.execute();
                }
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(autoCommit);
            }
        }
    }

    /**
     * Helper to safely truncate string values to avoid VARCHAR overflow in Db2.
     */
    public static String truncate(String value, int maxLength) {
        if (value == null) {
            return null;
        }
        return value.length() > maxLength ? value.substring(0, maxLength) : value;
    }

    private static String formatVectorJson(List<Double> embedding) {
        if (embedding == null || embedding.isEmpty()) {
            return "[]";
        }
        return "[" + embedding.stream()
                .map(Object::toString)
                .collect(Collectors.joining(",")) + "]";
    }

    /**
     * Inserts a record into DOC_GENERIC.
     */
    public void insertGenericDocument(GenericDocumentRecord record) throws SQLException {
        String sql = """
            INSERT INTO DOC_GENERIC (DOCUMENT_ID, DOCUMENT_NAME, CATEGORY, METADATA)
            VALUES (?, ?, ?, ?)
            """;
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            String metadataJson = "{}";
            if (record.metadata() != null) {
                try {
                    metadataJson = objectMapper.writeValueAsString(record.metadata());
                } catch (Exception e) {
                    LOG.log(Level.WARNING, "Failed to serialize generic metadata to JSON", e);
                }
            }
            ps.setString(1, truncate(record.documentId(), 36));
            ps.setString(2, truncate(record.documentName(), 256));
            ps.setString(3, truncate(record.category(), 128));
            ps.setString(4, metadataJson);
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_BUILDING_INSPECTION.
     */
    public void insertBuildingInspection(String documentId, BuildingInspectionMetadata meta, List<Double> embedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_BUILDING_INSPECTION (
                DOCUMENT_ID, DOCUMENT_NAME, INSPECTION_DATE, COUNTRY, MUNICIPALITY, ADDRESS,
                INSPECTOR_NAME, BUILDING_TYPE, CONSTRUCTION_YEAR, NUMBER_OF_FLOORS,
                PRIMARY_MATERIALS, TITLE, SUMMARY, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(meta.document() != null ? meta.document() : documentId, 256));
            ps.setString(3, truncate(meta.inspectionDate(), 32));
            ps.setString(4, truncate(meta.country(), 128));
            ps.setString(5, truncate(meta.municipality(), 128));
            ps.setString(6, truncate(meta.address(), 512));
            ps.setString(7, truncate(meta.inspectorName(), 128));
            ps.setString(8, truncate(meta.buildingType(), 128));
            if (meta.constructionYear() != null) {
                ps.setInt(9, meta.constructionYear());
            } else {
                ps.setNull(9, java.sql.Types.INTEGER);
            }
            if (meta.numberOfFloors() != null) {
                ps.setInt(10, meta.numberOfFloors());
            } else {
                ps.setNull(10, java.sql.Types.INTEGER);
            }
            ps.setString(11, truncate(meta.primaryMaterials(), 512));
            ps.setString(12, truncate(meta.title(), 512));
            ps.setString(13, truncate(meta.summary(), 1024));
            ps.setString(14, formatVectorJson(embedding));
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_DOCTOR_VISIT.
     */
    public void insertDoctorVisit(String documentId, DoctorVisitMetadata meta, List<Double> embedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_DOCTOR_VISIT (
                DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, PATIENT_AGE,
                PATIENT_GENDER, SEVERITY_LEVEL, TITLE, SUMMARY, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(meta.document() != null ? meta.document() : documentId, 256));
            ps.setString(3, truncate(meta.visitDate(), 32));
            ps.setString(4, truncate(meta.location(), 256));
            if (meta.patientAge() != null) {
                ps.setInt(5, meta.patientAge());
            } else {
                ps.setNull(5, java.sql.Types.INTEGER);
            }
            ps.setString(6, truncate(meta.patientGender(), 32));
            ps.setString(7, truncate(meta.severityLevel(), 64));
            ps.setString(8, truncate(meta.title(), 512));
            ps.setString(9, truncate(meta.summary(), 1024));
            ps.setString(10, formatVectorJson(embedding));
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_PROJECT_UPDATE.
     */
    public void insertProjectUpdate(String documentId, ProjectUpdateMetadata meta, List<Double> embedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_PROJECT_UPDATE (
                DOCUMENT_ID, DOCUMENT_NAME, PROJECT_TITLE, COMPANY_NAME, REPORT_DATE,
                REPORTING_PERIOD, QUARTER, PROJECT_MANAGER, PERCENTAGE_COMPLETE,
                TITLE, SUMMARY, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(meta.document() != null ? meta.document() : documentId, 256));
            ps.setString(3, truncate(meta.projectTitle(), 512));
            ps.setString(4, truncate(meta.companyName(), 256));
            ps.setString(5, truncate(meta.reportDate(), 32));
            ps.setString(6, truncate(meta.reportingPeriod(), 64));
            ps.setString(7, truncate(meta.quarter(), 32));
            ps.setString(8, truncate(meta.projectManager(), 128));
            if (meta.percentageComplete() != null) {
                ps.setInt(9, meta.percentageComplete());
            } else {
                ps.setNull(9, java.sql.Types.INTEGER);
            }
            ps.setString(10, truncate(meta.title(), 512));
            ps.setString(11, truncate(meta.summary(), 1024));
            ps.setString(12, formatVectorJson(embedding));
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_SOCIAL_SERVICES_VISIT.
     */
    public void insertSocialServicesVisit(String documentId, SocialServicesVisitMetadata meta, List<Double> embedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_SOCIAL_SERVICES_VISIT (
                DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, ADDRESS,
                VISIT_TYPE, CLIENT_NAME, CASE_SEVERITY, NEXT_FOLLOW_UP_DATE,
                TITLE, SUMMARY, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(meta.document() != null ? meta.document() : documentId, 256));
            ps.setString(3, truncate(meta.visitDate(), 32));
            ps.setString(4, truncate(meta.location(), 256));
            ps.setString(5, truncate(meta.address(), 512));
            ps.setString(6, truncate(meta.visitType(), 128));
            ps.setString(7, truncate(meta.clientName(), 128));
            ps.setString(8, truncate(meta.caseSeverity(), 64));
            ps.setString(9, truncate(meta.nextFollowUpDate(), 32));
            ps.setString(10, truncate(meta.title(), 512));
            ps.setString(11, truncate(meta.summary(), 1024));
            ps.setString(12, formatVectorJson(embedding));
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_TRAFFIC_INCIDENT.
     */
    public void insertTrafficIncident(String documentId, TrafficIncidentMetadata meta, List<Double> embedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_TRAFFIC_INCIDENT (
                DOCUMENT_ID, DOCUMENT_NAME, INCIDENT_DATE, INCIDENT_TIME, LOCATION,
                MUNICIPALITY, INCIDENT_NUMBER, INCIDENT_TYPE, REPORTING_OFFICER,
                NUMBER_OF_VEHICLES, WEATHER_CONDITIONS, ROAD_CONDITIONS,
                TITLE, SUMMARY, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(meta.document() != null ? meta.document() : documentId, 256));
            ps.setString(3, truncate(meta.incidentDate(), 32));
            ps.setString(4, truncate(meta.incidentTime(), 32));
            ps.setString(5, truncate(meta.location(), 256));
            ps.setString(6, truncate(meta.municipality(), 128));
            ps.setString(7, truncate(meta.incidentNumber(), 128));
            ps.setString(8, truncate(meta.incidentType(), 128));
            ps.setString(9, truncate(meta.reportingOfficer(), 128));
            if (meta.numberOfVehicles() != null) {
                ps.setInt(10, meta.numberOfVehicles());
            } else {
                ps.setNull(10, java.sql.Types.INTEGER);
            }
            ps.setString(11, truncate(meta.weatherConditions(), 512));
            ps.setString(12, truncate(meta.roadConditions(), 512));
            ps.setString(13, truncate(meta.title(), 512));
            ps.setString(14, truncate(meta.summary(), 1024));
            ps.setString(15, formatVectorJson(embedding));
            ps.executeUpdate();
        }
    }

    /**
     * Inserts a record into DOC_CUSTOM for a custom knowledge base.
     */
    public void insertCustomDocument(String documentId, String documentName, String knowledgeBaseId,
                                     CustomDocumentMetadata meta, List<Double> metaEmbedding) throws SQLException {
        String sql = """
            INSERT INTO DOC_CUSTOM (
                DOCUMENT_ID, DOCUMENT_NAME, KNOWLEDGE_BASE_ID,
                TITLE, SUMMARY, LANGUAGE, CONTENT_DATE, END_DATE, DOCUMENT_TYPE,
                AUTHOR_NAMES, ORGANIZATIONS, LOCATION, REFERENCE_NUMBER, KEYWORDS,
                PERSONS_MENTIONED, METADATA_EMBEDDING
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(64K)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(documentId, 36));
            ps.setString(2, truncate(documentName != null ? documentName : documentId, 256));
            ps.setString(3, truncate(knowledgeBaseId, 64));
            ps.setString(4, truncate(meta.title(), 512));
            ps.setString(5, truncate(meta.summary(), 1024));
            ps.setString(6, truncate(meta.language(), 16));
            ps.setString(7, truncate(meta.contentDate(), 32));
            ps.setString(8, truncate(meta.endDate(), 32));
            ps.setString(9, truncate(meta.documentType(), 128));
            ps.setString(10, truncate(meta.authorNames(), 512));
            ps.setString(11, truncate(meta.organizations(), 512));
            ps.setString(12, truncate(meta.location(), 256));
            ps.setString(13, truncate(meta.referenceNumber(), 128));
            ps.setString(14, truncate(meta.keywords(), 1024));
            ps.setString(15, truncate(meta.personsMentioned(), 512));
            ps.setString(16, formatVectorJson(metaEmbedding));
            ps.executeUpdate();
        }
    }

    // -------------------------------------------------------------------------
    // Knowledge bases
    // -------------------------------------------------------------------------

    private static KnowledgeBaseRecord mapKnowledgeBase(ResultSet rs) throws SQLException {
        Timestamp ts = rs.getTimestamp("CREATED_AT");
        int docCount = 0;
        try {
            docCount = rs.getInt("DOCUMENT_COUNT");
        } catch (SQLException ignored) {
            // DOCUMENT_COUNT column may not be present in every query
        }
        boolean isShared = false;
        try {
            isShared = rs.getInt("IS_SHARED") != 0;
        } catch (SQLException ignored) {
        }
        String createdBy = null;
        try {
            createdBy = rs.getString("CREATED_BY");
        } catch (SQLException ignored) {
        }
        return new KnowledgeBaseRecord(
                rs.getString("ID"),
                rs.getString("SLUG"),
                rs.getString("NAME"),
                rs.getString("DESCRIPTION"),
                rs.getString("STORED_CATEGORY"),
                rs.getString("ICON"),
                rs.getInt("IS_SEEDED") != 0,
                isShared,
                createdBy,
                ts != null ? ts.toInstant().toString() : null,
                docCount
        );
    }

    /**
     * Lists all knowledge bases (seeded first, then by name) along with document count.
     */
    public List<KnowledgeBaseRecord> listKnowledgeBases() throws SQLException {
        return listKnowledgeBases(null);
    }

    /**
     * Lists knowledge bases (seeded first, then by name) along with document count.
     * If user is specified, returns seeded KBs, shared KBs, and KBs created by user.
     * If user is null or blank, returns all knowledge bases.
     */
    public List<KnowledgeBaseRecord> listKnowledgeBases(String user) throws SQLException {
        boolean filterByUser = user != null && !user.isBlank();
        StringBuilder sql = new StringBuilder("""
            SELECT kb.ID, kb.SLUG, kb.NAME, kb.DESCRIPTION, kb.STORED_CATEGORY, kb.ICON,
                   kb.IS_SEEDED, kb.IS_SHARED, kb.CREATED_BY, kb.CREATED_AT
            FROM KNOWLEDGE_BASES kb
            """);
        if (filterByUser) {
            sql.append(" WHERE kb.IS_SEEDED = 1 OR kb.IS_SHARED = 1 OR kb.CREATED_BY = ?\n");
        }
        sql.append(" ORDER BY kb.IS_SEEDED DESC, kb.NAME ASC");

        List<KnowledgeBaseRecord> result = new ArrayList<>();
        try (Connection conn = connection()) {
            try (PreparedStatement ps = conn.prepareStatement(sql.toString())) {
                if (filterByUser) {
                    ps.setString(1, user);
                }
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        result.add(mapKnowledgeBase(rs));
                    }
                }
            }
            if (!result.isEmpty()) {
                Map<String, Integer> counts = loadDocumentCountsByCategory(conn);
                result.replaceAll(kb -> withDocumentCount(kb, counts));
            }
        }
        return result;
    }

    /**
     * Returns a single knowledge base by id, if present.
     */
    public Optional<KnowledgeBaseRecord> getKnowledgeBase(String id) throws SQLException {
        String sql = """
            SELECT kb.ID, kb.SLUG, kb.NAME, kb.DESCRIPTION, kb.STORED_CATEGORY, kb.ICON,
                   kb.IS_SEEDED, kb.IS_SHARED, kb.CREATED_BY, kb.CREATED_AT
            FROM KNOWLEDGE_BASES kb
            WHERE kb.ID = ?
            """;
        try (Connection conn = connection()) {
            KnowledgeBaseRecord kb = null;
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, id);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        kb = mapKnowledgeBase(rs);
                    }
                }
            }
            if (kb == null) {
                return Optional.empty();
            }
            return Optional.of(withDocumentCount(kb, loadDocumentCountsByCategory(conn)));
        }
    }

    /**
     * Counts distinct documents per stored category. A failure here (for example while
     * DOCUMENT_CHUNKS does not exist yet) must not hide the knowledge bases, so it yields no counts.
     */
    private Map<String, Integer> loadDocumentCountsByCategory(Connection conn) {
        String sql = """
            SELECT JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) AS CATEGORY,
                   COUNT(DISTINCT DOCUMENT_ID) AS DOC_COUNT
            FROM DOCUMENT_CHUNKS
            GROUP BY JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128))
            """;
        Map<String, Integer> counts = new HashMap<>();
        try (PreparedStatement ps = conn.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                String category = rs.getString("CATEGORY");
                if (category != null) {
                    counts.put(category, rs.getInt("DOC_COUNT"));
                }
            }
        } catch (SQLException e) {
            LOG.log(Level.WARNING, "Could not count documents per knowledge base; reporting 0: " + e.getMessage());
            counts.clear();
        }
        return counts;
    }

    private static KnowledgeBaseRecord withDocumentCount(KnowledgeBaseRecord kb, Map<String, Integer> counts) {
        return new KnowledgeBaseRecord(kb.id(), kb.slug(), kb.name(), kb.description(), kb.storedCategory(),
                kb.icon(), kb.isSeeded(), kb.isShared(), kb.createdBy(), kb.createdAt(),
                counts.getOrDefault(kb.storedCategory(), 0));
    }

    /**
     * Inserts a custom (non-seeded) knowledge base. Throws {@link SQLException} on
     * duplicate id, slug or stored category (unique indexes); the caller handles it.
     */
    public void insertKnowledgeBase(KnowledgeBaseRecord kb) throws SQLException {
        String sql = """
            INSERT INTO KNOWLEDGE_BASES (ID, SLUG, NAME, DESCRIPTION, STORED_CATEGORY, ICON, IS_SEEDED, IS_SHARED, CREATED_BY)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
            """;
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, truncate(kb.id(), 64));
            ps.setString(2, truncate(kb.slug(), 64));
            ps.setString(3, truncate(kb.name(), 256));
            ps.setString(4, truncate(kb.description(), 1024));
            ps.setString(5, truncate(kb.storedCategory(), 64));
            ps.setString(6, truncate(kb.icon(), 64));
            ps.setInt(7, kb.isShared() ? 1 : 0);
            ps.setString(8, truncate(kb.createdBy(), 128));
            ps.executeUpdate();
        }
    }

    /**
     * Deletes a non-seeded knowledge base.
     *
     * @return rows deleted; 0 if the KB does not exist or is seeded
     */
    public int deleteKnowledgeBase(String id) throws SQLException {
        Optional<KnowledgeBaseRecord> kbOpt = getKnowledgeBase(id);
        if (kbOpt.isEmpty() || kbOpt.get().isSeeded()) {
            return 0;
        }
        KnowledgeBaseRecord kb = kbOpt.get();

        // 1. Collect all document IDs associated with this knowledge base
        Set<String> docIds = new HashSet<>();
        try (Connection conn = connection()) {
            // Find in DOC_CUSTOM
            String customSql = "SELECT DOCUMENT_ID FROM DOC_CUSTOM WHERE KNOWLEDGE_BASE_ID = ?";
            try (PreparedStatement ps = conn.prepareStatement(customSql)) {
                ps.setString(1, id);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        String docId = rs.getString("DOCUMENT_ID");
                        if (docId != null) docIds.add(docId);
                    }
                }
            }

            // Also find in DOCUMENT_CHUNKS by stored category
            if (kb.storedCategory() != null && !kb.storedCategory().isBlank()) {
                String chunksSql = "SELECT DISTINCT DOCUMENT_ID FROM DOCUMENT_CHUNKS WHERE JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) = ?";
                try (PreparedStatement ps = conn.prepareStatement(chunksSql)) {
                    ps.setString(1, kb.storedCategory());
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) {
                            String docId = rs.getString("DOCUMENT_ID");
                            if (docId != null) docIds.add(docId);
                        }
                    }
                }
            }
        }

        // 2. Cascade delete each document and all associated chunks / files / custom rows
        for (String docId : docIds) {
            deleteDocument(docId);
        }

        // 3. Delete knowledge base record
        String sql = "DELETE FROM KNOWLEDGE_BASES WHERE ID = ? AND IS_SEEDED = 0";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, id);
            return ps.executeUpdate();
        }
    }


    /**
     * Deletes all chunks associated with a document ID as well as parent rows from typed tables.
     *
     * @param documentId the document identifier
     * @return number of deleted chunk rows
     */
    /**
     * Inserts or replaces a source document file BLOB in DOCUMENT_FILES.
     */
    public void insertDocumentFile(String documentId, String filename, String mimeType, long fileSize, byte[] content) throws SQLException {
        String sql = """
            MERGE INTO DOCUMENT_FILES AS target
            USING (VALUES (?, ?, ?, ?, ?)) AS src (DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CONTENT)
            ON target.DOCUMENT_ID = src.DOCUMENT_ID
            WHEN MATCHED THEN
                UPDATE SET FILENAME = src.FILENAME, MIME_TYPE = src.MIME_TYPE, FILE_SIZE = src.FILE_SIZE, CONTENT = src.CONTENT, CREATED_AT = CURRENT TIMESTAMP
            WHEN NOT MATCHED THEN
                INSERT (DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CONTENT, CREATED_AT)
                VALUES (src.DOCUMENT_ID, src.FILENAME, src.MIME_TYPE, src.FILE_SIZE, src.CONTENT, CURRENT TIMESTAMP)
            """;
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, documentId);
            ps.setString(2, filename != null ? filename : "document");
            ps.setString(3, mimeType);
            ps.setLong(4, fileSize);
            ps.setBytes(5, content != null ? content : new byte[0]);
            ps.executeUpdate();
        }
    }

    /**
     * Retrieves the stored source document file for a given document ID.
     */
    public Optional<DocumentFile> getDocumentFile(String documentId) throws SQLException {
        String sql = "SELECT DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CONTENT FROM DOCUMENT_FILES WHERE DOCUMENT_ID = ?";
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, documentId);
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    String filename = rs.getString("FILENAME");
                    String mimeType = rs.getString("MIME_TYPE");
                    long fileSize = rs.getLong("FILE_SIZE");
                    byte[] content = rs.getBytes("CONTENT");
                    return Optional.of(new DocumentFile(docId, filename, mimeType, fileSize, content));
                }
            }
        }
        return Optional.empty();
    }

    /**
     * Deletes all chunks associated with a document ID as well as parent rows from typed tables and stored source files.
     *
     * @param documentId the document identifier
     * @return number of deleted chunk rows
     */
    public int deleteDocument(String documentId) throws SQLException {
        String[] parentTables = new String[]{
                "DOCUMENT_FILES", "DOC_GENERIC", "DOC_BUILDING_INSPECTION", "DOC_DOCTOR_VISIT",
                "DOC_PROJECT_UPDATE", "DOC_SOCIAL_SERVICES_VISIT", "DOC_TRAFFIC_INCIDENT", "DOC_CUSTOM"
        };
        try (Connection conn = connection()) {
            for (String tbl : parentTables) {
                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM " + tbl + " WHERE DOCUMENT_ID = ?")) {
                    ps.setString(1, documentId);
                    ps.executeUpdate();
                } catch (SQLException e) {
                    LOG.log(Level.FINE, "Delete from parent table " + tbl + " had error: " + e.getMessage());
                }
            }
            String sql = "DELETE FROM DOCUMENT_CHUNKS WHERE DOCUMENT_ID = ?";
            try (PreparedStatement stmt = conn.prepareStatement(sql)) {
                stmt.setString(1, documentId);
                return stmt.executeUpdate();
            }
        }
    }

    // -------------------------------------------------------------------------
    // Explore Document (EXPLORE_DOCUMENTS / EXPLORE_CHUNKS)
    // Independent of DOC_GENERIC, DOCUMENT_FILES and DOCUMENT_CHUNKS.
    // -------------------------------------------------------------------------

    private static final String EXPLORE_DOC_COLUMNS =
            "DOCUMENT_ID, OWNER, CONTENT_HASH, FILENAME, MIME_TYPE, FILE_SIZE, PAGE_COUNT, LANGUAGE, "
            + "CHUNK_COUNT, EMBEDDING_MODEL, EMBEDDING_DIM, CREATED_AT, LAST_OPENED_AT";

    /**
     * Inserts an explore document and all its chunks in one transaction.
     * Fails with SQLSTATE 23505 if the owner already has a document with the same content hash;
     * callers should use {@link #findExploreDocumentByHash} first.
     *
     * @return the new document ID
     */
    public String insertExploreDocument(
            String owner, String contentHash, String filename, String mimeType, long fileSize,
            Integer pageCount, byte[] originalFile, String markdown, String language,
            String embeddingModel, List<ExploreChunkRecord> chunks) throws SQLException {

        String documentId = UUID.randomUUID().toString();
        String docSql = """
            INSERT INTO EXPLORE_DOCUMENTS (
                DOCUMENT_ID, OWNER, CONTENT_HASH, FILENAME, MIME_TYPE, FILE_SIZE, PAGE_COUNT,
                ORIGINAL_FILE, MARKDOWN, LANGUAGE, CHUNK_COUNT, EMBEDDING_MODEL, EMBEDDING_DIM
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """;
        try (Connection conn = connection()) {
            boolean autoCommit = conn.getAutoCommit();
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(docSql)) {
                    ps.setString(1, documentId);
                    ps.setString(2, truncate(owner, 128));
                    ps.setString(3, truncate(contentHash, 64));
                    ps.setString(4, truncate(filename != null ? filename : "document", 512));
                    ps.setString(5, truncate(mimeType, 128));
                    ps.setLong(6, fileSize);
                    if (pageCount != null) {
                        ps.setInt(7, pageCount);
                    } else {
                        ps.setNull(7, java.sql.Types.INTEGER);
                    }
                    ps.setBytes(8, originalFile != null ? originalFile : new byte[0]);
                    ps.setString(9, markdown != null ? markdown : "");
                    ps.setString(10, truncate(language, 16));
                    ps.setInt(11, chunks != null ? chunks.size() : 0);
                    ps.setString(12, truncate(embeddingModel, 256));
                    ps.setInt(13, getEmbeddingDimension());
                    ps.executeUpdate();
                }
                insertExploreChunks(conn, documentId, chunks);
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(autoCommit);
            }
        }
        return documentId;
    }

    /**
     * Replaces all chunks of an explore document (used to re-embed after an embedding model or
     * dimension change) and records the current embedding model and dimension on the document.
     */
    public void replaceExploreChunks(String documentId, String embeddingModel,
                                     List<ExploreChunkRecord> chunks) throws SQLException {
        try (Connection conn = connection()) {
            boolean autoCommit = conn.getAutoCommit();
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        "DELETE FROM EXPLORE_CHUNKS WHERE DOCUMENT_ID = ?")) {
                    ps.setString(1, documentId);
                    ps.executeUpdate();
                }
                insertExploreChunks(conn, documentId, chunks);
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE EXPLORE_DOCUMENTS SET CHUNK_COUNT = ?, EMBEDDING_MODEL = ?, EMBEDDING_DIM = ? "
                        + "WHERE DOCUMENT_ID = ?")) {
                    ps.setInt(1, chunks != null ? chunks.size() : 0);
                    ps.setString(2, truncate(embeddingModel, 256));
                    ps.setInt(3, getEmbeddingDimension());
                    ps.setString(4, documentId);
                    ps.executeUpdate();
                }
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(autoCommit);
            }
        }
    }

    private void insertExploreChunks(Connection conn, String documentId,
                                     List<ExploreChunkRecord> chunks) throws SQLException {
        if (chunks == null || chunks.isEmpty()) {
            return;
        }
        String sql = """
            INSERT INTO EXPLORE_CHUNKS (CHUNK_ID, DOCUMENT_ID, CHUNK_INDEX, CONTENT, HEADINGS, PAGES, EMBEDDING)
            VALUES (?, ?, ?, ?, ?, ?, VECTOR(CAST(? AS CLOB(1M)), %d, FLOAT32))
            """.formatted(getEmbeddingDimension());
        try (PreparedStatement ps = conn.prepareStatement(sql)) {
            for (ExploreChunkRecord chunk : chunks) {
                ps.setString(1, UUID.randomUUID().toString());
                ps.setString(2, documentId);
                ps.setInt(3, chunk.chunkIndex());
                ps.setString(4, chunk.content());
                ps.setString(5, toBoundedJsonList(chunk.headings(), 2048));
                ps.setString(6, toBoundedJsonList(chunk.pages(), 256));
                ps.setString(7, formatVectorJson(chunk.embedding()));
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    /** Serializes a list as a JSON array, dropping trailing items until it fits {@code maxLength}. */
    private String toBoundedJsonList(List<?> items, int maxLength) throws SQLException {
        if (items == null || items.isEmpty()) {
            return null;
        }
        List<?> current = items;
        try {
            String json = objectMapper.writeValueAsString(current);
            while (json.length() > maxLength && current.size() > 1) {
                current = current.subList(0, current.size() - 1);
                json = objectMapper.writeValueAsString(current);
            }
            return json.length() > maxLength ? null : json;
        } catch (Exception e) {
            throw new SQLException("Failed to serialize explore chunk list to JSON", e);
        }
    }

    /** Finds an owner's document by content hash, or empty if it was never processed. */
    public Optional<ExploreDocument> findExploreDocumentByHash(String owner, String contentHash) throws SQLException {
        String sql = "SELECT " + EXPLORE_DOC_COLUMNS
                + " FROM EXPLORE_DOCUMENTS WHERE OWNER = ? AND CONTENT_HASH = ?";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, owner);
            ps.setString(2, contentHash);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapExploreDocument(rs)) : Optional.empty();
            }
        }
    }

    /** Lists an owner's documents, most recently opened first. No BLOB or markdown is loaded. */
    public List<ExploreDocument> listExploreDocuments(String owner, int limit) throws SQLException {
        String sql = "SELECT " + EXPLORE_DOC_COLUMNS
                + " FROM EXPLORE_DOCUMENTS WHERE OWNER = ? ORDER BY LAST_OPENED_AT DESC FETCH FIRST ? ROWS ONLY";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, owner);
            ps.setInt(2, limit);
            try (ResultSet rs = ps.executeQuery()) {
                List<ExploreDocument> docs = new ArrayList<>();
                while (rs.next()) {
                    docs.add(mapExploreDocument(rs));
                }
                return docs;
            }
        }
    }

    /** Loads document metadata (no BLOB, no markdown). Owner checks are the caller's job. */
    public Optional<ExploreDocument> getExploreDocument(String documentId) throws SQLException {
        String sql = "SELECT " + EXPLORE_DOC_COLUMNS + " FROM EXPLORE_DOCUMENTS WHERE DOCUMENT_ID = ?";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapExploreDocument(rs)) : Optional.empty();
            }
        }
    }

    /** Loads the stored markdown of a document. */
    public Optional<String> getExploreMarkdown(String documentId) throws SQLException {
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT MARKDOWN FROM EXPLORE_DOCUMENTS WHERE DOCUMENT_ID = ?")) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.ofNullable(rs.getString("MARKDOWN")) : Optional.empty();
            }
        }
    }

    /** Loads the original uploaded file (reuses {@link DocumentFile}). */
    public Optional<DocumentFile> getExploreOriginalFile(String documentId) throws SQLException {
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, ORIGINAL_FILE "
                     + "FROM EXPLORE_DOCUMENTS WHERE DOCUMENT_ID = ?")) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return Optional.of(new DocumentFile(
                            rs.getString("DOCUMENT_ID"), rs.getString("FILENAME"), rs.getString("MIME_TYPE"),
                            rs.getLong("FILE_SIZE"), rs.getBytes("ORIGINAL_FILE")));
                }
            }
        }
        return Optional.empty();
    }

    /** Sets LAST_OPENED_AT to now. */
    public void touchExploreDocument(String documentId) throws SQLException {
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE EXPLORE_DOCUMENTS SET LAST_OPENED_AT = CURRENT TIMESTAMP WHERE DOCUMENT_ID = ?")) {
            ps.setString(1, documentId);
            ps.executeUpdate();
        }
    }

    /**
     * Vector search restricted to one explore document, closest chunks first.
     *
     * @throws IllegalStateException if the document was embedded with a different model or
     *         dimension than the current configuration ({@link ExploreDocument#needsReembedding()});
     *         re-embed with {@link #replaceExploreChunks} first
     */
    public List<ExploreChunkResult> searchExploreChunks(
            String documentId, List<Double> embedding, int topK) throws SQLException {
        Optional<ExploreDocument> doc = getExploreDocument(documentId);
        if (doc.isPresent() && doc.get().needsReembedding()) {
            throw new IllegalStateException(
                    "Explore document " + documentId + " needs re-embedding (embedding model or dimension changed)");
        }
        String sql = "SELECT CHUNK_ID, DOCUMENT_ID, CHUNK_INDEX, CONTENT, HEADINGS, PAGES, "
                + "VECTOR_DISTANCE(EMBEDDING, ?, COSINE) AS SCORE "
                + "FROM EXPLORE_CHUNKS WHERE DOCUMENT_ID = ? "
                + "ORDER BY SCORE ASC FETCH FIRST ? ROWS ONLY";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, formatVectorJson(embedding));
            ps.setString(2, documentId);
            ps.setInt(3, topK);
            try (ResultSet rs = ps.executeQuery()) {
                List<ExploreChunkResult> results = new ArrayList<>();
                while (rs.next()) {
                    results.add(new ExploreChunkResult(
                            rs.getString("CHUNK_ID"), rs.getString("DOCUMENT_ID"), rs.getInt("CHUNK_INDEX"),
                            rs.getString("CONTENT"),
                            parseJsonList(rs.getString("HEADINGS"), new TypeReference<List<String>>() {}),
                            parseJsonList(rs.getString("PAGES"), new TypeReference<List<Integer>>() {}),
                            rs.getDouble("SCORE")));
                }
                return results;
            }
        }
    }

    /**
     * Deletes an explore document and its chunks.
     *
     * @return true if the document row existed
     */
    public boolean deleteExploreDocument(String documentId) throws SQLException {
        try (Connection conn = connection()) {
            boolean autoCommit = conn.getAutoCommit();
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        "DELETE FROM EXPLORE_CHUNKS WHERE DOCUMENT_ID = ?")) {
                    ps.setString(1, documentId);
                    ps.executeUpdate();
                }
                int deleted;
                try (PreparedStatement ps = conn.prepareStatement(
                        "DELETE FROM EXPLORE_DOCUMENTS WHERE DOCUMENT_ID = ?")) {
                    ps.setString(1, documentId);
                    deleted = ps.executeUpdate();
                }
                conn.commit();
                return deleted > 0;
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(autoCommit);
            }
        }
    }

    private ExploreDocument mapExploreDocument(ResultSet rs) throws SQLException {
        int pageCount = rs.getInt("PAGE_COUNT");
        Integer pages = rs.wasNull() ? null : pageCount;
        int dim = rs.getInt("EMBEDDING_DIM");
        Integer embeddingDim = rs.wasNull() ? null : dim;
        String embeddingModel = rs.getString("EMBEDDING_MODEL");
        Timestamp created = rs.getTimestamp("CREATED_AT");
        Timestamp opened = rs.getTimestamp("LAST_OPENED_AT");
        return new ExploreDocument(
                rs.getString("DOCUMENT_ID"), rs.getString("OWNER"), rs.getString("CONTENT_HASH"),
                rs.getString("FILENAME"), rs.getString("MIME_TYPE"), rs.getLong("FILE_SIZE"), pages,
                rs.getString("LANGUAGE"), rs.getInt("CHUNK_COUNT"), embeddingModel, embeddingDim,
                created != null ? created.toInstant().toString() : null,
                opened != null ? opened.toInstant().toString() : null,
                exploreNeedsReembedding(embeddingModel, embeddingDim));
    }

    /** True when stored vectors were made with a different model or dimension than the current config. */
    private boolean exploreNeedsReembedding(String storedModel, Integer storedDim) {
        String currentModel = (config != null) ? config.getOllamaEmbeddingModel() : null;
        boolean modelDiffers = storedModel == null
                || (currentModel != null && !storedModel.equals(currentModel));
        boolean dimDiffers = storedDim == null || storedDim != getEmbeddingDimension();
        return modelDiffers || dimDiffers;
    }

    private <T> List<T> parseJsonList(String json, TypeReference<List<T>> type) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return objectMapper.readValue(json, type);
        } catch (Exception e) {
            LOG.log(Level.FINE, "Failed to parse explore JSON list: " + json, e);
            return List.of();
        }
    }

    /**
     * Lists summaries of all stored documents grouped by document ID.
     *
     * @param category optional category filter — when non-null and non-blank, only documents
     *                 whose stored CATEGORY column matches are returned.
     */
    public List<DocumentSummary> listDocuments(String category) throws SQLException {
        // Wrap in a derived table so the outer ORDER BY can reference the
        // already-computed created_at alias rather than repeating MIN(CREATED_AT).
        // The category filter is applied inside the inner SELECT (before GROUP BY)
        // so Db2 can use DOCUMENT_CHUNKS_CATEGORY_IDX to prune rows before aggregation.
        boolean hasCategory = category != null && !category.isBlank();

        // For known built-in categories, collapse the two DB round-trips into a single
        // JOIN query so typed metadata (title, summary, domain fields) is returned
        // alongside the chunk aggregation in one ResultSet.
        Set<String> builtInCategories = Set.of(
                "building_inspection", "doctor_visit", "project_update",
                "social_services_visit", "traffic_incident");

        if (hasCategory && builtInCategories.contains(category)) {
            return listDocumentsWithJoin(category);
        }

        String sql = """
            SELECT doc.DOCUMENT_ID, doc.filename, doc.category, doc.chunk_count, doc.created_at,
                   f.MIME_TYPE, f.FILE_SIZE
            FROM (
                SELECT DOCUMENT_ID,
                       FILENAME AS filename,
                       CATEGORY AS category,
                       COUNT(*) AS chunk_count,
                       MIN(CREATED_AT) AS created_at
                FROM DOCUMENT_CHUNKS
            """
            + (hasCategory
                ? "    WHERE CATEGORY = ?\n"
                : "")
            + """
                GROUP BY DOCUMENT_ID, CATEGORY, FILENAME
            ) AS doc
            LEFT JOIN DOCUMENT_FILES f ON doc.DOCUMENT_ID = f.DOCUMENT_ID
            ORDER BY doc.created_at DESC
            """;

        List<DocumentSummary> results = new ArrayList<>();
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            if (hasCategory) {
                stmt.setString(1, category);
            }
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    String rowFilename = rs.getString("filename");
                    String rowCategory = rs.getString("category");
                    int chunkCount = rs.getInt("chunk_count");
                    Timestamp ts = rs.getTimestamp("created_at");
                    String createdAt = ts != null ? ts.toInstant().toString() : "";
                    String mimeType = rs.getString("MIME_TYPE");
                    long rawFileSize = rs.getLong("FILE_SIZE");
                    Long fileSize = rs.wasNull() ? null : rawFileSize;

                    results.add(new DocumentSummary(
                            docId,
                            rowFilename != null ? rowFilename : "",
                            rowCategory != null ? rowCategory : "",
                            chunkCount,
                            createdAt,
                            mimeType,
                            fileSize
                    ));
                }
            } // end try (ResultSet)
        } // end try (PreparedStatement + Connection)

        // Enrich with typed_metadata, title, and summary (fallback path for custom / no-category)
        return enrichDocumentSummaries(results, category);
    }

    /**
     * Executes a single JOIN query that combines the chunk aggregation with the typed metadata
     * table for the given built-in category, returning fully-enriched {@link DocumentSummary}
     * objects without a second DB round-trip.
     *
     * @param category one of the five built-in category strings
     */
    private List<DocumentSummary> listDocumentsWithJoin(String category) throws SQLException {
        String typedTable = switch (category) {
            case "building_inspection"   -> "DOC_BUILDING_INSPECTION";
            case "doctor_visit"          -> "DOC_DOCTOR_VISIT";
            case "project_update"        -> "DOC_PROJECT_UPDATE";
            case "social_services_visit" -> "DOC_SOCIAL_SERVICES_VISIT";
            case "traffic_incident"      -> "DOC_TRAFFIC_INCIDENT";
            default -> throw new IllegalArgumentException("Not a built-in category: " + category);
        };

        // Build a single query: inner GROUP-BY + LEFT JOIN to DOCUMENT_FILES + LEFT JOIN to typed table.
        // The WHERE CATEGORY = ? inside the inner SELECT lets Db2 use DOCUMENT_CHUNKS_CATEGORY_IDX.
        String sql =
            "SELECT doc.DOCUMENT_ID, doc.filename, doc.category, doc.chunk_count, doc.created_at, " +
            "       f.MIME_TYPE, f.FILE_SIZE, " +
            "       b.* " +
            "FROM ( " +
            "    SELECT DOCUMENT_ID, " +
            "           FILENAME AS filename, " +
            "           CATEGORY AS category, " +
            "           COUNT(*) AS chunk_count, " +
            "           MIN(CREATED_AT) AS created_at " +
            "    FROM DOCUMENT_CHUNKS " +
            "    WHERE CATEGORY = ? " +
            "    GROUP BY DOCUMENT_ID, CATEGORY, FILENAME " +
            ") AS doc " +
            "LEFT JOIN DOCUMENT_FILES f ON doc.DOCUMENT_ID = f.DOCUMENT_ID " +
            "LEFT JOIN " + typedTable + " b ON doc.DOCUMENT_ID = b.DOCUMENT_ID " +
            "ORDER BY doc.created_at DESC";

        List<DocumentSummary> results = new ArrayList<>();
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, category);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    String rowFilename = rs.getString("filename");
                    String rowCategory = rs.getString("category");
                    int chunkCount = rs.getInt("chunk_count");
                    Timestamp ts = rs.getTimestamp("created_at");
                    String createdAt = ts != null ? ts.toInstant().toString() : "";
                    String mimeType = rs.getString("MIME_TYPE");
                    long rawFileSize = rs.getLong("FILE_SIZE");
                    Long fileSize = rs.wasNull() ? null : rawFileSize;

                    // mapTypedRow reads all domain-specific columns (including TITLE/SUMMARY) from
                    // the ResultSet — the typed table columns are present because of the LEFT JOIN.
                    Map<String, Object> typedMeta = mapTypedRow(category, rs);
                    String title   = (String) typedMeta.get("title");
                    String summary = (String) typedMeta.get("summary");

                    results.add(new DocumentSummary(
                            docId,
                            rowFilename != null ? rowFilename : "",
                            rowCategory != null ? rowCategory : "",
                            chunkCount,
                            createdAt,
                            mimeType,
                            fileSize,
                            title,
                            summary,
                            typedMeta.isEmpty() ? null : typedMeta
                    ));
                }
            }
        }
        return results;
    }

    /**
     * Finds documents by exact filename in DOCUMENT_FILES, populating metadata from typed tables or DOC_GENERIC.
     * If no metadata exists in typed tables or DOC_GENERIC, typed_metadata will be an empty map ({}).
     *
     * @param filename the document filename to search for
     * @param includeEmbeddings whether to include vector embeddings in typed_metadata
     * @return list of matching DocumentSummary objects, or empty list if not found
     */
    public List<DocumentSummary> findDocumentsByFilename(String filename, boolean includeEmbeddings) throws SQLException {
        if (filename == null || filename.isBlank()) {
            return Collections.emptyList();
        }

        // 1. Query DOCUMENT_FILES matching FILENAME (omitting BLOB content)
        String fileSql = """
            SELECT DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CREATED_AT
            FROM DOCUMENT_FILES
            WHERE FILENAME = ?
            ORDER BY CREATED_AT DESC
            """;

        List<DocumentSummary> files = new ArrayList<>();
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(fileSql)) {
            ps.setString(1, filename);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    String rowFilename = rs.getString("FILENAME");
                    String mimeType = rs.getString("MIME_TYPE");
                    long rawFileSize = rs.getLong("FILE_SIZE");
                    Long fileSize = rs.wasNull() ? null : rawFileSize;
                    Timestamp ts = rs.getTimestamp("CREATED_AT");
                    String createdAt = ts != null ? ts.toInstant().toString() : "";

                    files.add(new DocumentSummary(
                            docId,
                            rowFilename != null ? rowFilename : filename,
                            "",
                            0,
                            createdAt,
                            mimeType,
                            fileSize
                    ));
                }
            }
        }

        if (files.isEmpty()) {
            return Collections.emptyList();
        }

        // 2. Enrich each found document with chunk count, category, and typed metadata
        List<DocumentSummary> result = new ArrayList<>(files.size());
        for (DocumentSummary doc : files) {
            String docId = doc.documentId();
            String category = "";
            int chunkCount = 0;
            String createdAt = doc.createdAt();

            // Check DOCUMENT_CHUNKS for category and chunk_count
            String chunkSql = """
                SELECT JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) AS category,
                       COUNT(*) AS chunk_count,
                       MIN(CREATED_AT) AS min_created_at
                FROM DOCUMENT_CHUNKS
                WHERE DOCUMENT_ID = ?
                GROUP BY JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128))
                """;

            try (Connection conn = connection();
                 PreparedStatement ps = conn.prepareStatement(chunkSql)) {
                ps.setString(1, docId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        String c = rs.getString("category");
                        if (c != null && !c.isBlank()) {
                            category = c;
                        }
                        chunkCount = rs.getInt("chunk_count");
                        Timestamp ts = rs.getTimestamp("min_created_at");
                        if (ts != null && (createdAt == null || createdAt.isBlank())) {
                            createdAt = ts.toInstant().toString();
                        }
                    }
                }
            }

            // If category wasn't found in DOCUMENT_CHUNKS, check VIEW_ALL_DOCUMENTS
            if (category.isBlank()) {
                String viewSql = "SELECT DOC_TYPE, CREATED_AT FROM VIEW_ALL_DOCUMENTS WHERE DOCUMENT_ID = ?";
                try (Connection conn = connection();
                     PreparedStatement ps = conn.prepareStatement(viewSql)) {
                    ps.setString(1, docId);
                    try (ResultSet rs = ps.executeQuery()) {
                        if (rs.next()) {
                            String docType = rs.getString("DOC_TYPE");
                            if (docType != null && !docType.isBlank()) {
                                category = docType;
                            }
                            Timestamp ts = rs.getTimestamp("CREATED_AT");
                            if (ts != null && (createdAt == null || createdAt.isBlank())) {
                                createdAt = ts.toInstant().toString();
                            }
                        }
                    }
                }
            }

            // 3. Fetch typed metadata or generic metadata
            Map<String, Object> typedMeta = new HashMap<>();
            if (!category.isBlank()) {
                Map<String, Object> fetched = fetchTypedMetadata(docId, category, includeEmbeddings);
                if (fetched != null && !fetched.isEmpty()) {
                    typedMeta.putAll(fetched);
                }
            } else {
                // If category is still unknown, try checking all typed tables and DOC_GENERIC
                for (String cat : List.of("building_inspection", "doctor_visit", "project_update", "social_services_visit", "traffic_incident", "generic")) {
                    Map<String, Object> fetched = fetchTypedMetadata(docId, cat, includeEmbeddings);
                    if (fetched != null && !fetched.isEmpty()) {
                        typedMeta.putAll(fetched);
                        category = cat;
                        break;
                    }
                }
            }

            String title = (String) typedMeta.get("title");
            String summary = (String) typedMeta.get("summary");

            result.add(new DocumentSummary(
                    docId,
                    doc.filename(),
                    category,
                    chunkCount,
                    createdAt,
                    doc.mimeType(),
                    doc.fileSize(),
                    title,
                    summary,
                    typedMeta // Always non-null map (empty if no metadata)
            ));
        }

        return result;
    }

    /**
     * Enriches a list of document summaries with metadata from typed tables.
     */
    private List<DocumentSummary> enrichDocumentSummaries(List<DocumentSummary> summaries, String filterCategory) throws SQLException {
        if (summaries.isEmpty()) {
            return summaries;
        }

        // Map of documentId -> DocumentSummary
        // Group by category to fetch metadata efficiently
        Map<String, Map<String, Object>> metadataByDocId = new HashMap<>();

        if (filterCategory != null && !filterCategory.isBlank()) {
            metadataByDocId.putAll(fetchTypedMetadataForCategory(filterCategory));
        } else {
            // Fetch for all supported categories
            for (String cat : List.of("building_inspection", "doctor_visit", "project_update", "social_services_visit", "traffic_incident", "custom")) {
                metadataByDocId.putAll(fetchTypedMetadataForCategory(cat));
            }
        }

        List<DocumentSummary> enriched = new ArrayList<>(summaries.size());
        for (DocumentSummary doc : summaries) {
            Map<String, Object> meta = metadataByDocId.get(doc.documentId());
            String title = null;
            String summary = null;
            Map<String, Object> typedMeta = null;

            if (meta != null && !meta.isEmpty()) {
                title = (String) meta.get("title");
                summary = (String) meta.get("summary");
                typedMeta = meta;
            }

            enriched.add(new DocumentSummary(
                    doc.documentId(),
                    doc.filename(),
                    doc.category(),
                    doc.chunkCount(),
                    doc.createdAt(),
                    doc.mimeType(),
                    doc.fileSize(),
                    title,
                    summary,
                    typedMeta
            ));
        }
        return enriched;
    }

    private Map<String, Map<String, Object>> fetchTypedMetadataForCategory(String category) throws SQLException {
        String sql = switch (category) {
            case "building_inspection" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, INSPECTION_DATE, COUNTRY, MUNICIPALITY, ADDRESS, " +
                "INSPECTOR_NAME, BUILDING_TYPE, CONSTRUCTION_YEAR, NUMBER_OF_FLOORS, " +
                "PRIMARY_MATERIALS, TITLE, SUMMARY, CREATED_AT FROM DOC_BUILDING_INSPECTION";
            case "doctor_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, PATIENT_AGE, PATIENT_GENDER, " +
                "SEVERITY_LEVEL, TITLE, SUMMARY, CREATED_AT FROM DOC_DOCTOR_VISIT";
            case "project_update" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, PROJECT_TITLE, COMPANY_NAME, REPORT_DATE, REPORTING_PERIOD, " +
                "QUARTER, PROJECT_MANAGER, PERCENTAGE_COMPLETE, TITLE, SUMMARY, CREATED_AT FROM DOC_PROJECT_UPDATE";
            case "social_services_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, ADDRESS, VISIT_TYPE, CLIENT_NAME, " +
                "CASE_SEVERITY, NEXT_FOLLOW_UP_DATE, TITLE, SUMMARY, CREATED_AT FROM DOC_SOCIAL_SERVICES_VISIT";
            case "traffic_incident" ->
                "SELECT DOCUMENT_ID, INCIDENT_DATE, INCIDENT_TIME, LOCATION, MUNICIPALITY, " +
                "INCIDENT_NUMBER, INCIDENT_TYPE, REPORTING_OFFICER, NUMBER_OF_VEHICLES, " +
                "WEATHER_CONDITIONS, ROAD_CONDITIONS, TITLE, SUMMARY, CREATED_AT FROM DOC_TRAFFIC_INCIDENT";
            case "custom" ->
                "SELECT " + CUSTOM_COLUMNS_NO_EMBEDDING + " FROM DOC_CUSTOM";
            // Any other category is treated as a custom knowledge base id stored in DOC_CUSTOM.
            default ->
                "SELECT " + CUSTOM_COLUMNS_NO_EMBEDDING + " FROM DOC_CUSTOM WHERE KNOWLEDGE_BASE_ID = ?";
        };

        boolean builtIn = List.of("building_inspection", "doctor_visit", "project_update",
                "social_services_visit", "traffic_incident", "custom").contains(category);
        String mapCategory = builtIn ? category : "custom";

        Map<String, Map<String, Object>> results = new HashMap<>();
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            if (!builtIn) {
                ps.setString(1, category);
            }
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    Map<String, Object> m = mapTypedRow(mapCategory, rs);
                    if (docId != null && !m.isEmpty()) {
                        results.put(docId, m);
                    }
                }
            }
        }
        return results;
    }

    private Map<String, Object> mapTypedRow(String category, ResultSet rs) throws SQLException {
        return mapTypedRow(category, rs, false);
    }

    private Map<String, Object> mapTypedRow(String category, ResultSet rs, boolean includeEmbeddings) throws SQLException {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        switch (category) {
            case "building_inspection" -> {
                putIfNotNull(m, "title",              rs.getString("TITLE"));
                putIfNotNull(m, "summary",            rs.getString("SUMMARY"));
                putIfNotNull(m, "inspection_date",    rs.getString("INSPECTION_DATE"));
                putIfNotNull(m, "country",            rs.getString("COUNTRY"));
                putIfNotNull(m, "municipality",       rs.getString("MUNICIPALITY"));
                putIfNotNull(m, "address",            rs.getString("ADDRESS"));
                putIfNotNull(m, "inspector_name",     rs.getString("INSPECTOR_NAME"));
                putIfNotNull(m, "building_type",      rs.getString("BUILDING_TYPE"));
                int cy = rs.getInt("CONSTRUCTION_YEAR"); if (!rs.wasNull()) m.put("construction_year", cy);
                int nf = rs.getInt("NUMBER_OF_FLOORS"); if (!rs.wasNull()) m.put("number_of_floors", nf);
                putIfNotNull(m, "primary_materials",  rs.getString("PRIMARY_MATERIALS"));
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
            case "doctor_visit" -> {
                putIfNotNull(m, "title",           rs.getString("TITLE"));
                putIfNotNull(m, "summary",         rs.getString("SUMMARY"));
                putIfNotNull(m, "visit_date",      rs.getString("VISIT_DATE"));
                putIfNotNull(m, "location",        rs.getString("LOCATION"));
                int pa = rs.getInt("PATIENT_AGE"); if (!rs.wasNull()) m.put("patient_age", pa);
                putIfNotNull(m, "patient_gender",  rs.getString("PATIENT_GENDER"));
                putIfNotNull(m, "severity_level",  rs.getString("SEVERITY_LEVEL"));
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
            case "project_update" -> {
                putIfNotNull(m, "title",                rs.getString("TITLE"));
                putIfNotNull(m, "summary",              rs.getString("SUMMARY"));
                putIfNotNull(m, "project_title",        rs.getString("PROJECT_TITLE"));
                putIfNotNull(m, "company_name",         rs.getString("COMPANY_NAME"));
                putIfNotNull(m, "report_date",          rs.getString("REPORT_DATE"));
                putIfNotNull(m, "reporting_period",     rs.getString("REPORTING_PERIOD"));
                putIfNotNull(m, "quarter",              rs.getString("QUARTER"));
                putIfNotNull(m, "project_manager",      rs.getString("PROJECT_MANAGER"));
                int pc = rs.getInt("PERCENTAGE_COMPLETE"); if (!rs.wasNull()) m.put("percentage_complete", pc);
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
            case "social_services_visit" -> {
                putIfNotNull(m, "title",                rs.getString("TITLE"));
                putIfNotNull(m, "summary",              rs.getString("SUMMARY"));
                putIfNotNull(m, "visit_date",           rs.getString("VISIT_DATE"));
                putIfNotNull(m, "location",             rs.getString("LOCATION"));
                putIfNotNull(m, "address",              rs.getString("ADDRESS"));
                putIfNotNull(m, "visit_type",           rs.getString("VISIT_TYPE"));
                putIfNotNull(m, "client_name",          rs.getString("CLIENT_NAME"));
                putIfNotNull(m, "case_severity",        rs.getString("CASE_SEVERITY"));
                putIfNotNull(m, "next_follow_up_date",  rs.getString("NEXT_FOLLOW_UP_DATE"));
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
            case "traffic_incident" -> {
                putIfNotNull(m, "title",               rs.getString("TITLE"));
                putIfNotNull(m, "summary",             rs.getString("SUMMARY"));
                putIfNotNull(m, "incident_date",       rs.getString("INCIDENT_DATE"));
                putIfNotNull(m, "incident_time",       rs.getString("INCIDENT_TIME"));
                putIfNotNull(m, "location",            rs.getString("LOCATION"));
                putIfNotNull(m, "municipality",        rs.getString("MUNICIPALITY"));
                putIfNotNull(m, "incident_number",     rs.getString("INCIDENT_NUMBER"));
                putIfNotNull(m, "incident_type",       rs.getString("INCIDENT_TYPE"));
                putIfNotNull(m, "reporting_officer",   rs.getString("REPORTING_OFFICER"));
                int nv = rs.getInt("NUMBER_OF_VEHICLES"); if (!rs.wasNull()) m.put("number_of_vehicles", nv);
                putIfNotNull(m, "weather_conditions",  rs.getString("WEATHER_CONDITIONS"));
                putIfNotNull(m, "road_conditions",     rs.getString("ROAD_CONDITIONS"));
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
            case "custom" -> {
                putIfNotNull(m, "title",              rs.getString("TITLE"));
                putIfNotNull(m, "summary",            rs.getString("SUMMARY"));
                putIfNotNull(m, "language",           rs.getString("LANGUAGE"));
                putIfNotNull(m, "content_date",       rs.getString("CONTENT_DATE"));
                putIfNotNull(m, "end_date",           rs.getString("END_DATE"));
                putIfNotNull(m, "document_type",      rs.getString("DOCUMENT_TYPE"));
                putIfNotNull(m, "author_names",       rs.getString("AUTHOR_NAMES"));
                putIfNotNull(m, "organizations",      rs.getString("ORGANIZATIONS"));
                putIfNotNull(m, "location",           rs.getString("LOCATION"));
                putIfNotNull(m, "reference_number",   rs.getString("REFERENCE_NUMBER"));
                putIfNotNull(m, "keywords",           rs.getString("KEYWORDS"));
                putIfNotNull(m, "persons_mentioned",  rs.getString("PERSONS_MENTIONED"));
                if (includeEmbeddings) {
                    addVectorEmbeddingIfPresent(m, rs, "METADATA_EMBEDDING");
                }
            }
        }
        return m;
    }

    private void addVectorEmbeddingIfPresent(Map<String, Object> map, ResultSet rs, String columnName) {
        try {
            byte[] embBytes = rs.getBytes(columnName);
            if (embBytes != null && embBytes.length > 0) {
                double[] vec = decodeLittleEndianFloats(embBytes);
                List<Double> list = new ArrayList<>(vec.length);
                for (double d : vec) {
                    list.add(d);
                }
                map.put("metadata_embedding", list);
            }
        } catch (SQLException ignored) {
            // Column may not be in result set or null
        }
    }

    /**
     * Lists chunk summaries for a given document.
     */
    public List<ChunkSummary> listChunks(String documentId) throws SQLException {
        String sql = "SELECT ID, CONTENT, METADATA, CREATED_AT FROM DOCUMENT_CHUNKS WHERE DOCUMENT_ID = ? ORDER BY CREATED_AT ASC";
        List<ChunkSummary> results = new ArrayList<>();

        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, documentId);
            try (ResultSet rs = stmt.executeQuery()) {
                while (rs.next()) {
                    String chunkId = rs.getString("ID");
                    String content = rs.getString("CONTENT");
                    String metadataJson = rs.getString("METADATA");
                    Timestamp ts = rs.getTimestamp("CREATED_AT");
                    String createdAt = ts != null ? ts.toInstant().toString() : "";

                    int chunkIndex = 0;
                    List<Integer> pages = Collections.emptyList();
                    List<String> headings = Collections.emptyList();

                    if (metadataJson != null && !metadataJson.isBlank()) {
                        try {
                            Map<String, Object> metaMap = objectMapper.readValue(metadataJson, new TypeReference<>() {});
                            if (metaMap.get("chunk_index") instanceof Number num) {
                                chunkIndex = num.intValue();
                            }
                            if (metaMap.get("pages") instanceof List<?> rawPages) {
                                pages = rawPages.stream()
                                        .filter(Number.class::isInstance)
                                        .map(n -> ((Number) n).intValue())
                                        .toList();
                            }
                            if (metaMap.get("headings") instanceof List<?> rawHeadings) {
                                headings = rawHeadings.stream()
                                        .map(Object::toString)
                                        .toList();
                            }
                        } catch (Exception e) {
                            LOG.log(Level.FINE, "Failed to parse chunk metadata JSON for chunk " + chunkId, e);
                        }
                    }

                    String preview = "";
                    if (content != null) {
                        preview = content.substring(0, Math.min(200, content.length()));
                    }

                    results.add(new ChunkSummary(
                            chunkId,
                            chunkIndex,
                            pages,
                            headings,
                            preview,
                            content != null ? content : "",
                            createdAt
                    ));
                }
            }
        }
        return results;
    }

    /**
     * Retrieves full detail of a specific chunk.
     */
    public Optional<ChunkDetail> getChunk(String documentId, String chunkId) throws SQLException {
        String sql = "SELECT ID, DOCUMENT_ID, CONTENT, METADATA, CREATED_AT FROM DOCUMENT_CHUNKS WHERE DOCUMENT_ID = ? AND ID = ?";
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, documentId);
            stmt.setString(2, chunkId);
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    String id = rs.getString("ID");
                    String docId = rs.getString("DOCUMENT_ID");
                    String content = rs.getString("CONTENT");
                    String metadataJson = rs.getString("METADATA");
                    Timestamp ts = rs.getTimestamp("CREATED_AT");
                    String createdAt = ts != null ? ts.toInstant().toString() : "";

                    Map<String, Object> metadata = Collections.emptyMap();
                    if (metadataJson != null && !metadataJson.isBlank()) {
                        try {
                            metadata = objectMapper.readValue(metadataJson, new TypeReference<>() {});
                        } catch (Exception e) {
                            LOG.log(Level.FINE, "Failed to parse metadata JSON for chunk " + id, e);
                        }
                    }

                    return Optional.of(new ChunkDetail(
                            id,
                            docId,
                            content,
                            metadata,
                            createdAt
                    ));
                }
            }
        }
        return Optional.empty();
    }

    // -------------------------------------------------------------------------
    // Search methods
    // -------------------------------------------------------------------------

    /**
     * Backward-compatible overload (category-only) used by hybrid search.
     */
    public List<SearchResultItem> semanticSearch(List<Double> embedding, int topK, String category) throws SQLException {
        return semanticSearch(embedding, topK, category, null, null, null);
    }

    /**
     * Performs a semantic (vector) search using VECTOR_DISTANCE.
     * Falls back to Java-side cosine computation if the driver rejects the SQL.
     *
     * @param embedding  query embedding vector
     * @param topK       maximum results
     * @param category   optional category filter
     * @param documentId optional single-document scope
     * @param filters    optional whitelisted metadata key→value filters (LIKE, case-insensitive)
     * @param text       optional free-text scope filter (contains, case-insensitive) on the typed
     *                   table TITLE, SUMMARY and DOCUMENT_NAME; requires category
     */
    public List<SearchResultItem> semanticSearch(
            List<Double> embedding, int topK, String category,
            String documentId, Map<String, String> filters, String text) throws SQLException {

        String embeddingJson = "[" + embedding.stream()
                .map(Object::toString)
                .collect(Collectors.joining(",")) + "]";

        boolean hasCategory   = category   != null && !category.isBlank();
        boolean hasDocumentId = documentId != null && !documentId.isBlank();
        boolean hasText       = text       != null && !text.isBlank() && hasCategory;
        boolean hasFilters    = filters    != null && !filters.isEmpty() && hasCategory;

        // Build WHERE clauses
        StringBuilder where = new StringBuilder();
        if (hasCategory) {
            where.append("JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) = ? ");
        }
        if (hasDocumentId) {
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID = ? ");
        }
        if (hasFilters) {
            String subSelect = buildFilterSubSelect(category, filters);
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID IN (").append(subSelect).append(") ");
        }
        if (hasText) {
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID IN (").append(buildTextSubSelect(category)).append(") ");
        }
        String whereClause = where.isEmpty() ? "" : "WHERE " + where;

        String sql = "SELECT ID, DOCUMENT_ID, CONTENT, METADATA, "
                + "VECTOR_DISTANCE(EMBEDDING, ?, COSINE) AS SCORE "
                + "FROM DOCUMENT_CHUNKS "
                + whereClause
                + "ORDER BY SCORE ASC "
                + "FETCH FIRST ? ROWS ONLY";

        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {

            int paramIndex = 1;
            ps.setString(paramIndex++, embeddingJson);
            if (hasCategory)   { ps.setString(paramIndex++, category); }
            if (hasDocumentId) { ps.setString(paramIndex++, documentId); }
            if (hasFilters)    { paramIndex = bindFilterParams(ps, category, filters, paramIndex); }
            if (hasText)       { paramIndex = bindTextParams(ps, text, paramIndex); }
            ps.setInt(paramIndex, topK);

            try (ResultSet rs = ps.executeQuery()) {
                List<SearchResultItem> results = new ArrayList<>();
                while (rs.next()) {
                    results.add(mapSearchRow(rs, rs.getDouble("SCORE")));
                }
                return enrichWithTypedMetadata(results, category);
            }
        } catch (SQLException e) {
            // SQL state "42" prefix covers syntax / function not found errors (SQL0104N etc.)
            if (e.getSQLState() != null && e.getSQLState().startsWith("42")) {
                LOG.log(Level.WARNING, "VECTOR_DISTANCE SQL failed (state={0}), falling back to Java cosine: {1}",
                        new Object[]{e.getSQLState(), e.getMessage()});
                return semanticSearchJavaFallback(embedding, topK, category, documentId, filters, text);
            }
            throw e;
        }
    }

    /**
     * Fallback semantic search: fetch all rows (with optional filters),
     * decode the EMBEDDING byte[] column, compute cosine distance in Java.
     */
    private List<SearchResultItem> semanticSearchJavaFallback(
            List<Double> queryEmbedding, int topK, String category,
            String documentId, Map<String, String> filters, String text) throws SQLException {

        boolean hasCategory   = category   != null && !category.isBlank();
        boolean hasDocumentId = documentId != null && !documentId.isBlank();
        boolean hasText       = text       != null && !text.isBlank() && hasCategory;
        boolean hasFilters    = filters    != null && !filters.isEmpty() && hasCategory;

        StringBuilder where = new StringBuilder();
        if (hasCategory) {
            where.append("JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) = ? ");
        }
        if (hasDocumentId) {
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID = ? ");
        }
        if (hasFilters) {
            String subSelect = buildFilterSubSelect(category, filters);
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID IN (").append(subSelect).append(") ");
        }
        if (hasText) {
            if (!where.isEmpty()) where.append("AND ");
            where.append("DOCUMENT_ID IN (").append(buildTextSubSelect(category)).append(") ");
        }
        String whereClause = where.isEmpty() ? "" : "WHERE " + where;

        String sql = "SELECT ID, DOCUMENT_ID, CONTENT, METADATA, EMBEDDING "
                + "FROM DOCUMENT_CHUNKS "
                + whereClause;

        double[] queryVec = queryEmbedding.stream().mapToDouble(Double::doubleValue).toArray();

        List<SearchResultItem> candidates = new ArrayList<>();
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            int paramIndex = 1;
            if (hasCategory)   { ps.setString(paramIndex++, category); }
            if (hasDocumentId) { ps.setString(paramIndex++, documentId); }
            if (hasFilters)    { paramIndex = bindFilterParams(ps, category, filters, paramIndex); }
            if (hasText)       { paramIndex = bindTextParams(ps, text, paramIndex); }
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    byte[] embBytes = rs.getBytes("EMBEDDING");
                    if (embBytes == null) continue;
                    double[] storedVec = decodeLittleEndianFloats(embBytes);
                    double distance = cosineDistance(queryVec, storedVec);
                    candidates.add(mapSearchRow(rs, distance));
                }
            }
        }

        candidates.sort(Comparator.comparingDouble(item -> item.score() != null ? item.score() : Double.MAX_VALUE));
        List<SearchResultItem> top = new ArrayList<>(candidates.subList(0, Math.min(topK, candidates.size())));
        return enrichWithTypedMetadata(top, category);
    }

    /**
     * Enriches search results with {@code title} and {@code typed_metadata} from the
     * typed DOC_* table when a category is present. Performs one batch query per
     * category using an IN-list of the result document IDs.
     */
    private List<SearchResultItem> enrichWithTypedMetadata(
            List<SearchResultItem> results, String category) throws SQLException {

        if (results.isEmpty() || category == null || category.isBlank()) {
            return results;
        }

        // Collect distinct document IDs
        List<String> docIds = results.stream()
                .map(SearchResultItem::documentId)
                .filter(id -> id != null && !id.isBlank())
                .distinct()
                .collect(Collectors.toList());

        if (docIds.isEmpty()) return results;

        // Build IN-list query for the typed table
        String tableSql = switch (category) {
            case "building_inspection" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, INSPECTION_DATE, COUNTRY, MUNICIPALITY, ADDRESS, " +
                "INSPECTOR_NAME, BUILDING_TYPE, CONSTRUCTION_YEAR, NUMBER_OF_FLOORS, " +
                "PRIMARY_MATERIALS, TITLE, SUMMARY, CREATED_AT FROM DOC_BUILDING_INSPECTION";
            case "doctor_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, PATIENT_AGE, PATIENT_GENDER, " +
                "SEVERITY_LEVEL, TITLE, SUMMARY, CREATED_AT FROM DOC_DOCTOR_VISIT";
            case "project_update" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, PROJECT_TITLE, COMPANY_NAME, REPORT_DATE, REPORTING_PERIOD, " +
                "QUARTER, PROJECT_MANAGER, PERCENTAGE_COMPLETE, TITLE, SUMMARY, CREATED_AT FROM DOC_PROJECT_UPDATE";
            case "social_services_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, ADDRESS, VISIT_TYPE, CLIENT_NAME, " +
                "CASE_SEVERITY, NEXT_FOLLOW_UP_DATE, TITLE, SUMMARY, CREATED_AT FROM DOC_SOCIAL_SERVICES_VISIT";
            case "traffic_incident" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, INCIDENT_DATE, INCIDENT_TIME, LOCATION, MUNICIPALITY, " +
                "INCIDENT_NUMBER, INCIDENT_TYPE, REPORTING_OFFICER, NUMBER_OF_VEHICLES, " +
                "WEATHER_CONDITIONS, ROAD_CONDITIONS, TITLE, SUMMARY, CREATED_AT FROM DOC_TRAFFIC_INCIDENT";
            default -> null;
        };

        if (tableSql == null) return results;

        String placeholders = docIds.stream().map(id -> "?").collect(Collectors.joining(","));
        String sql = tableSql + " WHERE DOCUMENT_ID IN (" + placeholders + ")";

        Map<String, Map<String, Object>> typedByDocId = new HashMap<>();
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            for (int i = 0; i < docIds.size(); i++) {
                ps.setString(i + 1, docIds.get(i));
            }
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String docId = rs.getString("DOCUMENT_ID");
                    Map<String, Object> m = mapTypedRow(category, rs);
                    typedByDocId.put(docId, m);
                }
            }
        }

        // Rebuild result list with enriched title / typed_metadata
        List<SearchResultItem> enriched = new ArrayList<>(results.size());
        for (SearchResultItem item : results) {
            Map<String, Object> typed = typedByDocId.get(item.documentId());
            if (typed == null) {
                enriched.add(item);
            } else {
                String title = (String) typed.get("title");
                enriched.add(new SearchResultItem(
                        item.chunkId(), item.documentId(), item.score(),
                        item.content(), item.metadata(), title, typed));
            }
        }
        return enriched;
    }

    // -------------------------------------------------------------------------
    // Filter sub-select helpers
    // -------------------------------------------------------------------------

    /**
     * Builds a parameterised sub-select like:
     * {@code SELECT DOCUMENT_ID FROM DOC_X WHERE UPPER(col1) LIKE ? AND UPPER(col2) LIKE ?}
     *
     * Numeric columns are cast to VARCHAR before applying UPPER/LIKE.
     */
    private static String buildFilterSubSelect(String category, Map<String, String> filters) {
        Map<String, String> whitelist = filterWhitelistFor(category);
        // Derive the table name from the first entry (all entries share the same table)
        String tableName = whitelist.values().iterator().next().split("\\.")[0];

        StringBuilder sb = new StringBuilder("SELECT DOCUMENT_ID FROM ").append(tableName).append(" WHERE ");
        List<String> conditions = new ArrayList<>();
        for (String key : filters.keySet()) {
            String tableCol = whitelist.get(key);
            if (tableCol == null) continue; // unknown key already rejected by SearchResource
            String col = tableCol.split("\\.")[1];
            if (NUMERIC_FILTER_COLUMNS.contains(tableCol)) {
                conditions.add("UPPER(CAST(" + col + " AS VARCHAR(64))) LIKE ?");
            } else {
                conditions.add("UPPER(" + col + ") LIKE ?");
            }
        }
        sb.append(String.join(" AND ", conditions));
        return sb.toString();
    }

    /**
     * Builds the free-text scope sub-select, matching the UI list (title, summary, filename):
     * {@code SELECT DOCUMENT_ID FROM DOC_X WHERE UPPER(TITLE) LIKE ? OR UPPER(SUMMARY) LIKE ? OR UPPER(DOCUMENT_NAME) LIKE ?}
     */
    private static String buildTextSubSelect(String category) {
        Map<String, String> whitelist = filterWhitelistFor(category);
        String tableName = whitelist.values().iterator().next().split("\\.")[0];
        return "SELECT DOCUMENT_ID FROM " + tableName
                + " WHERE UPPER(TITLE) LIKE ? OR UPPER(SUMMARY) LIKE ? OR UPPER(DOCUMENT_NAME) LIKE ?";
    }

    /** Binds the three LIKE parameters for {@link #buildTextSubSelect}. Returns the next index. */
    private static int bindTextParams(PreparedStatement ps, String text, int paramIndex) throws SQLException {
        String pattern = "%" + text.trim().toUpperCase() + "%";
        for (int i = 0; i < 3; i++) {
            ps.setString(paramIndex++, pattern);
        }
        return paramIndex;
    }

    /**
     * Binds the LIKE parameters for each filter value, starting at {@code paramIndex}.
     * Returns the next available parameter index.
     */
    private static int bindFilterParams(
            PreparedStatement ps, String category,
            Map<String, String> filters, int paramIndex) throws SQLException {
        Map<String, String> whitelist = filterWhitelistFor(category);
        for (Map.Entry<String, String> entry : filters.entrySet()) {
            if (!whitelist.containsKey(entry.getKey())) continue; // skip unknown keys
            ps.setString(paramIndex++, "%" + entry.getValue().toUpperCase() + "%");
        }
        return paramIndex;
    }

    /**
     * Performs a keyword (LIKE) search across CONTENT.
     *
     * @param terms    the terms to search for (each bound as %term%)
     * @param topK     maximum number of results
     * @param category optional category filter
     * @param mode     "and" or "or" (default "and")
     */
    public List<SearchResultItem> keywordSearch(
            List<String> terms, int topK, String category, String mode) throws SQLException {

        if (terms == null || terms.isEmpty()) {
            return Collections.emptyList();
        }

        boolean useOr = "or".equalsIgnoreCase(mode);
        String joinOp = useOr ? " OR " : " AND ";
        String termConditions = terms.stream()
                .map(t -> "CONTENT LIKE ?")
                .collect(Collectors.joining(joinOp));

        boolean hasCategory = category != null && !category.isBlank();
        StringBuilder sql = new StringBuilder("SELECT ID, DOCUMENT_ID, CONTENT, METADATA FROM DOCUMENT_CHUNKS WHERE (");
        sql.append(termConditions).append(")");
        if (hasCategory) {
            sql.append(" AND JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) = ?");
        }
        sql.append(" FETCH FIRST ? ROWS ONLY");

        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql.toString())) {

            int paramIndex = 1;
            for (String term : terms) {
                ps.setString(paramIndex++, "%" + term + "%");
            }
            if (hasCategory) {
                ps.setString(paramIndex++, category);
            }
            ps.setInt(paramIndex, topK);

            try (ResultSet rs = ps.executeQuery()) {
                List<SearchResultItem> results = new ArrayList<>();
                while (rs.next()) {
                    results.add(mapSearchRow(rs, null));
                }
                return results;
            }
        }
    }

    // -------------------------------------------------------------------------
    // Private search helpers
    // -------------------------------------------------------------------------

    private SearchResultItem mapSearchRow(ResultSet rs, Double score) throws SQLException {
        String id = rs.getString("ID");
        String docId = rs.getString("DOCUMENT_ID");
        String content = rs.getString("CONTENT");
        String metadataJson = rs.getString("METADATA");

        Map<String, Object> metadata = Collections.emptyMap();
        if (metadataJson != null && !metadataJson.isBlank()) {
            try {
                metadata = objectMapper.readValue(metadataJson, new TypeReference<>() {});
            } catch (Exception e) {
                LOG.log(Level.FINE, "Failed to parse metadata JSON for chunk " + id, e);
            }
        }
        return new SearchResultItem(id, docId, score, content, metadata);
    }

    private static double[] decodeLittleEndianFloats(byte[] bytes) {
        int count = bytes.length / 4;
        double[] result = new double[count];
        ByteBuffer buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < count; i++) {
            result[i] = buf.getFloat();
        }
        return result;
    }

    private static double cosineDistance(double[] q, double[] s) {
        int len = Math.min(q.length, s.length);
        double dot = 0.0, normQ = 0.0, normS = 0.0;
        for (int i = 0; i < len; i++) {
            dot += q[i] * s[i];
            normQ += q[i] * q[i];
            normS += s[i] * s[i];
        }
        double denom = Math.sqrt(normQ) * Math.sqrt(normS);
        if (denom == 0.0) return 1.0;
        return 1.0 - dot / denom;
    }

    /**
     * Returns full metadata for a single document by combining data from
     * DOCUMENT_CHUNKS, DOCUMENT_FILES, and the matching typed DOC_* table.
     *
     * @return map with keys: document_id, filename, category, chunk_count, created_at,
     *         mime_type, file_size, file_created_at, and per-type typed fields.
     *         Returns null when the document is not found.
     */
    public Map<String, Object> getDocumentDetail(String documentId) throws SQLException {
        // 1. Get chunk count + base fields from DOCUMENT_CHUNKS
        String chunkSql = """
            SELECT JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512)) AS filename,
                   JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) AS category,
                   COUNT(*) AS chunk_count,
                   MIN(CREATED_AT) AS created_at
            FROM DOCUMENT_CHUNKS
            WHERE DOCUMENT_ID = ?
            GROUP BY JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512)),
                     JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128))
            """;

        String filename = null;
        String category = null;
        int chunkCount = 0;
        String createdAt = null;

        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(chunkSql)) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    filename = rs.getString("filename");
                    category = rs.getString("category");
                    chunkCount = rs.getInt("chunk_count");
                    Timestamp ts = rs.getTimestamp("created_at");
                    createdAt = ts != null ? ts.toInstant().toString() : "";
                } else {
                    return null; // document not found
                }
            }
        }

        // 2. Get file info from DOCUMENT_FILES
        String mimeType = null;
        Long fileSize = null;
        String fileCreatedAt = null;
        String filenameFallback = filename;

        String fileSql = "SELECT FILENAME, MIME_TYPE, FILE_SIZE, CREATED_AT FROM DOCUMENT_FILES WHERE DOCUMENT_ID = ?";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(fileSql)) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    if (filenameFallback == null) filenameFallback = rs.getString("FILENAME");
                    mimeType = rs.getString("MIME_TYPE");
                    long rawSize = rs.getLong("FILE_SIZE");
                    fileSize = rs.wasNull() ? null : rawSize;
                    Timestamp ts = rs.getTimestamp("CREATED_AT");
                    fileCreatedAt = ts != null ? ts.toInstant().toString() : null;
                }
            }
        }
        if (filename == null) filename = filenameFallback;

        // 3. Query the matching typed table
        Map<String, Object> typedMeta = new java.util.LinkedHashMap<>();
        if (category != null) {
            typedMeta = fetchTypedMetadata(documentId, category);
        }

        // 4. Assemble result
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("document_id", documentId);
        result.put("filename", filename != null ? filename : "");
        result.put("category", category != null ? category : "");
        result.put("chunk_count", chunkCount);
        result.put("created_at", createdAt != null ? createdAt : "");
        result.put("mime_type", mimeType);
        result.put("file_size", fileSize);
        result.put("file_created_at", fileCreatedAt);
        result.put("typed_metadata", typedMeta.isEmpty() ? null : typedMeta);
        return result;
    }

    private Map<String, Object> fetchTypedMetadata(String documentId, String category) throws SQLException {
        return fetchTypedMetadata(documentId, category, false);
    }

    private Map<String, Object> fetchTypedMetadata(String documentId, String category, boolean includeEmbeddings) throws SQLException {
        String sql = switch (category) {
            case "building_inspection" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, INSPECTION_DATE, COUNTRY, MUNICIPALITY, ADDRESS, " +
                "INSPECTOR_NAME, BUILDING_TYPE, CONSTRUCTION_YEAR, NUMBER_OF_FLOORS, " +
                "PRIMARY_MATERIALS, TITLE, SUMMARY, METADATA_EMBEDDING, CREATED_AT FROM DOC_BUILDING_INSPECTION WHERE DOCUMENT_ID = ?";
            case "doctor_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, PATIENT_AGE, PATIENT_GENDER, " +
                "SEVERITY_LEVEL, TITLE, SUMMARY, METADATA_EMBEDDING, CREATED_AT FROM DOC_DOCTOR_VISIT WHERE DOCUMENT_ID = ?";
            case "project_update" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, PROJECT_TITLE, COMPANY_NAME, REPORT_DATE, REPORTING_PERIOD, " +
                "QUARTER, PROJECT_MANAGER, PERCENTAGE_COMPLETE, TITLE, SUMMARY, METADATA_EMBEDDING, CREATED_AT FROM DOC_PROJECT_UPDATE WHERE DOCUMENT_ID = ?";
            case "social_services_visit" ->
                "SELECT DOCUMENT_ID, DOCUMENT_NAME, VISIT_DATE, LOCATION, ADDRESS, VISIT_TYPE, CLIENT_NAME, " +
                "CASE_SEVERITY, NEXT_FOLLOW_UP_DATE, TITLE, SUMMARY, METADATA_EMBEDDING, CREATED_AT FROM DOC_SOCIAL_SERVICES_VISIT WHERE DOCUMENT_ID = ?";
            case "traffic_incident" ->
                "SELECT DOCUMENT_ID, INCIDENT_DATE, INCIDENT_TIME, LOCATION, MUNICIPALITY, " +
                "INCIDENT_NUMBER, INCIDENT_TYPE, REPORTING_OFFICER, NUMBER_OF_VEHICLES, " +
                "WEATHER_CONDITIONS, ROAD_CONDITIONS, TITLE, SUMMARY, METADATA_EMBEDDING, CREATED_AT FROM DOC_TRAFFIC_INCIDENT WHERE DOCUMENT_ID = ?";
            case "custom" -> CUSTOM_BY_DOCUMENT_ID_SQL;
            default -> null;
        };

        if (sql == null) {
            // Custom knowledge bases store their category as the KB's stored category; look in DOC_CUSTOM first.
            try (Connection conn = connection();
                 PreparedStatement ps = conn.prepareStatement(CUSTOM_BY_DOCUMENT_ID_SQL)) {
                ps.setString(1, documentId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        return mapTypedRow("custom", rs, includeEmbeddings);
                    }
                }
            }
            // Check DOC_GENERIC if not in typed categories
            String genericSql = "SELECT DOCUMENT_ID, DOCUMENT_NAME, CATEGORY, METADATA, CREATED_AT FROM DOC_GENERIC WHERE DOCUMENT_ID = ?";
            try (Connection conn = connection();
                 PreparedStatement ps = conn.prepareStatement(genericSql)) {
                ps.setString(1, documentId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        String rawJson = rs.getString("METADATA");
                        if (rawJson != null && !rawJson.isBlank()) {
                            try {
                                @SuppressWarnings("unchecked")
                                Map<String, Object> parsed = objectMapper.readValue(rawJson, Map.class);
                                return parsed;
                            } catch (Exception ignored) {
                            }
                        }
                    }
                }
            }
            return Collections.emptyMap();
        }

        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, documentId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return mapTypedRow(category, rs, includeEmbeddings);
                }
            }
        }
        return Collections.emptyMap();
    }

    private static void putIfNotNull(Map<String, Object> map, String key, String value) {
        if (value != null && !value.isBlank()) {
            map.put(key, value);
        }
    }

    // -------------------------------------------------------------------------
    // Explore Transcripts (EXPLORE_TRANSCRIPTS)
    // -------------------------------------------------------------------------

    private static final String TRANSCRIPT_SUMMARY_COLUMNS =
            "TRANSCRIPT_ID, OWNER, CONTENT_HASH, FILENAME, MIME_TYPE, FILE_SIZE, DURATION_SECONDS, "
            + "LANGUAGE, CASE WHEN ORIGINAL_FILE IS NOT NULL THEN 1 ELSE 0 END AS HAS_MEDIA, "
            + "MODEL, CREATED_AT, LAST_OPENED_AT";

    private static final String TRANSCRIPT_FULL_COLUMNS =
            "TRANSCRIPT_ID, OWNER, CONTENT_HASH, FILENAME, MIME_TYPE, FILE_SIZE, DURATION_SECONDS, "
            + "LANGUAGE, CASE WHEN ORIGINAL_FILE IS NOT NULL THEN 1 ELSE 0 END AS HAS_MEDIA, "
            + "TEXT, SRT, VTT, RAW_JSON, MODEL, CREATED_AT, LAST_OPENED_AT";

    public String insertTranscript(
            String owner, String contentHash, String filename, String mimeType, long fileSize,
            Double durationSeconds, String language, byte[] originalFile,
            String text, String srt, String vtt, String rawJson, String model) throws SQLException {

        String transcriptId = UUID.randomUUID().toString();
        String sql = """
            INSERT INTO EXPLORE_TRANSCRIPTS (
                TRANSCRIPT_ID, OWNER, CONTENT_HASH, FILENAME, MIME_TYPE, FILE_SIZE,
                DURATION_SECONDS, LANGUAGE, ORIGINAL_FILE, TEXT, SRT, VTT, RAW_JSON, MODEL
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """;
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, transcriptId);
            ps.setString(2, truncate(owner, 128));
            ps.setString(3, truncate(contentHash, 64));
            ps.setString(4, truncate(filename != null ? filename : "media", 512));
            ps.setString(5, truncate(mimeType, 128));
            ps.setLong(6, fileSize);
            if (durationSeconds != null) {
                ps.setDouble(7, durationSeconds);
            } else {
                ps.setNull(7, java.sql.Types.DOUBLE);
            }
            ps.setString(8, truncate(language, 16));
            if (originalFile != null && originalFile.length > 0) {
                ps.setBytes(9, originalFile);
            } else {
                ps.setNull(9, java.sql.Types.BLOB);
            }
            ps.setString(10, text != null ? text : "");
            ps.setString(11, srt != null ? srt : "");
            ps.setString(12, vtt != null ? vtt : "");
            ps.setString(13, rawJson != null ? rawJson : "");
            ps.setString(14, truncate(model, 256));
            ps.executeUpdate();
        }
        return transcriptId;
    }

    public Optional<TranscriptRecord> findTranscriptByHash(String owner, String contentHash) throws SQLException {
        String sql = "SELECT " + TRANSCRIPT_FULL_COLUMNS
                + " FROM EXPLORE_TRANSCRIPTS WHERE OWNER = ? AND CONTENT_HASH = ?";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, owner);
            ps.setString(2, contentHash);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapTranscriptRecord(rs, true)) : Optional.empty();
            }
        }
    }

    public List<TranscriptRecord> listTranscripts(String owner, int limit) throws SQLException {
        String sql = "SELECT " + TRANSCRIPT_SUMMARY_COLUMNS
                + " FROM EXPLORE_TRANSCRIPTS WHERE OWNER = ? ORDER BY LAST_OPENED_AT DESC FETCH FIRST ? ROWS ONLY";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, owner);
            ps.setInt(2, limit);
            try (ResultSet rs = ps.executeQuery()) {
                List<TranscriptRecord> list = new ArrayList<>();
                while (rs.next()) {
                    list.add(mapTranscriptRecord(rs, false));
                }
                return list;
            }
        }
    }

    public Optional<TranscriptRecord> getTranscript(String transcriptId) throws SQLException {
        String sql = "SELECT " + TRANSCRIPT_FULL_COLUMNS + " FROM EXPLORE_TRANSCRIPTS WHERE TRANSCRIPT_ID = ?";
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, transcriptId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(mapTranscriptRecord(rs, true)) : Optional.empty();
            }
        }
    }

    public Optional<DocumentFile> getTranscriptMediaFile(String transcriptId) throws SQLException {
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT TRANSCRIPT_ID, FILENAME, MIME_TYPE, FILE_SIZE, ORIGINAL_FILE "
                     + "FROM EXPLORE_TRANSCRIPTS WHERE TRANSCRIPT_ID = ? AND ORIGINAL_FILE IS NOT NULL")) {
            ps.setString(1, transcriptId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    byte[] fileBytes = rs.getBytes("ORIGINAL_FILE");
                    if (fileBytes != null && fileBytes.length > 0) {
                        return Optional.of(new DocumentFile(
                                rs.getString("TRANSCRIPT_ID"), rs.getString("FILENAME"), rs.getString("MIME_TYPE"),
                                rs.getLong("FILE_SIZE"), fileBytes));
                    }
                }
            }
        }
        return Optional.empty();
    }

    public void touchTranscript(String transcriptId) throws SQLException {
        try (Connection conn = connection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE EXPLORE_TRANSCRIPTS SET LAST_OPENED_AT = CURRENT TIMESTAMP WHERE TRANSCRIPT_ID = ?")) {
            ps.setString(1, transcriptId);
            ps.executeUpdate();
        }
    }

    public boolean deleteTranscript(String transcriptId) throws SQLException {
        try (Connection conn = connection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "DELETE FROM EXPLORE_TRANSCRIPT_TRANSLATIONS WHERE TRANSCRIPT_ID = ?")) {
                ps.setString(1, transcriptId);
                ps.executeUpdate();
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "DELETE FROM EXPLORE_TRANSCRIPTS WHERE TRANSCRIPT_ID = ?")) {
                ps.setString(1, transcriptId);
                return ps.executeUpdate() > 0;
            }
        }
    }

    public String saveTranscriptTranslation(
            String transcriptId,
            String owner,
            String targetLanguage,
            String format,
            String content) throws SQLException {

        try (Connection conn = connection()) {
            String checkSql = "SELECT TRANSLATION_ID FROM EXPLORE_TRANSCRIPT_TRANSLATIONS WHERE TRANSCRIPT_ID = ? AND TARGET_LANGUAGE = ? AND FORMAT = ?";
            try (PreparedStatement checkStmt = conn.prepareStatement(checkSql)) {
                checkStmt.setString(1, transcriptId);
                checkStmt.setString(2, targetLanguage);
                checkStmt.setString(3, format);
                try (ResultSet rs = checkStmt.executeQuery()) {
                    if (rs.next()) {
                        String translationId = rs.getString("TRANSLATION_ID");
                        String updateSql = "UPDATE EXPLORE_TRANSCRIPT_TRANSLATIONS SET CONTENT = ?, UPDATED_AT = CURRENT TIMESTAMP WHERE TRANSLATION_ID = ?";
                        try (PreparedStatement updateStmt = conn.prepareStatement(updateSql)) {
                            updateStmt.setString(1, content);
                            updateStmt.setString(2, translationId);
                            updateStmt.executeUpdate();
                        }
                        return translationId;
                    }
                }
            }

            String translationId = java.util.UUID.randomUUID().toString();
            String insertSql = """
                INSERT INTO EXPLORE_TRANSCRIPT_TRANSLATIONS (
                    TRANSLATION_ID, TRANSCRIPT_ID, OWNER, TARGET_LANGUAGE, FORMAT, CONTENT, CREATED_AT, UPDATED_AT
                ) VALUES (?, ?, ?, ?, ?, ?, CURRENT TIMESTAMP, CURRENT TIMESTAMP)
                """;
            try (PreparedStatement insertStmt = conn.prepareStatement(insertSql)) {
                insertStmt.setString(1, translationId);
                insertStmt.setString(2, transcriptId);
                insertStmt.setString(3, owner);
                insertStmt.setString(4, targetLanguage);
                insertStmt.setString(5, format);
                insertStmt.setString(6, content);
                insertStmt.executeUpdate();
            }
            return translationId;
        }
    }

    public List<TranscriptTranslationRecord> listTranscriptTranslations(String transcriptId, String owner) throws SQLException {
        String sql = """
            SELECT TRANSLATION_ID, TRANSCRIPT_ID, OWNER, TARGET_LANGUAGE, FORMAT, CONTENT, CREATED_AT, UPDATED_AT
            FROM EXPLORE_TRANSCRIPT_TRANSLATIONS
            WHERE TRANSCRIPT_ID = ? AND OWNER = ?
            ORDER BY CREATED_AT ASC
            """;
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, transcriptId);
            stmt.setString(2, owner);
            try (ResultSet rs = stmt.executeQuery()) {
                List<TranscriptTranslationRecord> list = new ArrayList<>();
                while (rs.next()) {
                    list.add(mapTranscriptTranslationRecord(rs));
                }
                return list;
            }
        }
    }

    public Optional<TranscriptTranslationRecord> getTranscriptTranslation(
            String transcriptId, String owner, String targetLanguage, String format) throws SQLException {
        String sql = """
            SELECT TRANSLATION_ID, TRANSCRIPT_ID, OWNER, TARGET_LANGUAGE, FORMAT, CONTENT, CREATED_AT, UPDATED_AT
            FROM EXPLORE_TRANSCRIPT_TRANSLATIONS
            WHERE TRANSCRIPT_ID = ? AND OWNER = ? AND TARGET_LANGUAGE = ? AND FORMAT = ?
            """;
        try (Connection conn = connection();
             PreparedStatement stmt = conn.prepareStatement(sql)) {
            stmt.setString(1, transcriptId);
            stmt.setString(2, owner);
            stmt.setString(3, targetLanguage);
            stmt.setString(4, format);
            try (ResultSet rs = stmt.executeQuery()) {
                return rs.next() ? Optional.of(mapTranscriptTranslationRecord(rs)) : Optional.empty();
            }
        }
    }

    private TranscriptTranslationRecord mapTranscriptTranslationRecord(ResultSet rs) throws SQLException {
        java.sql.Timestamp created = rs.getTimestamp("CREATED_AT");
        java.sql.Timestamp updated = rs.getTimestamp("UPDATED_AT");
        return new TranscriptTranslationRecord(
                rs.getString("TRANSLATION_ID"),
                rs.getString("TRANSCRIPT_ID"),
                rs.getString("OWNER"),
                rs.getString("TARGET_LANGUAGE"),
                rs.getString("FORMAT"),
                rs.getString("CONTENT"),
                created != null ? created.toInstant().toString() : null,
                updated != null ? updated.toInstant().toString() : null
        );
    }

    private TranscriptRecord mapTranscriptRecord(ResultSet rs, boolean full) throws SQLException {
        int hasMediaInt = rs.getInt("HAS_MEDIA");
        boolean hasMedia = hasMediaInt == 1;
        double dur = rs.getDouble("DURATION_SECONDS");
        Double duration = rs.wasNull() ? null : dur;
        java.sql.Timestamp created = rs.getTimestamp("CREATED_AT");
        java.sql.Timestamp opened = rs.getTimestamp("LAST_OPENED_AT");

        return new TranscriptRecord(
                rs.getString("TRANSCRIPT_ID"),
                rs.getString("OWNER"),
                rs.getString("CONTENT_HASH"),
                rs.getString("FILENAME"),
                rs.getString("MIME_TYPE"),
                rs.getLong("FILE_SIZE"),
                duration,
                rs.getString("LANGUAGE"),
                hasMedia,
                full ? rs.getString("TEXT") : null,
                full ? rs.getString("SRT") : null,
                full ? rs.getString("VTT") : null,
                full ? rs.getString("RAW_JSON") : null,
                rs.getString("MODEL"),
                created != null ? created.toInstant().toString() : null,
                opened != null ? opened.toInstant().toString() : null
        );
    }

    /**
     * Checks database connectivity by executing a quick query.
     */
    public boolean ping() {
        if (ds == null) {
            return false;
        }
        try (Connection conn = ds.getConnection();
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery("VALUES 1")) {
            return rs.next();
        } catch (SQLException e) {
            LOG.log(Level.FINE, "Db2 ping failed: " + e.getMessage());
            return false;
        }
    }
}
