package lab.aidemo.ingestion.db;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.Properties;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.InputStream;
import java.sql.Blob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Lightweight Standalone Java CLI tool for high-performance Db2 Export and Import.
 * Preserves 4096-dimension vector embeddings using JSONL format.
 *
 * <p>DOCUMENT_FILES is handled separately: BLOB content is written as individual binary
 * files under a {@code DOCUMENT_FILES/} subdirectory; the JSONL file for that table
 * records only the scalar metadata columns (no CONTENT column).
 */
public class Db2TransferCli {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    /**
     * Tables exported/imported via JSONL (scalar + vector columns only).
     * DOCUMENT_FILES is handled separately because its CONTENT column is a BLOB(100M).
     */
    private static final List<String> JSONL_TABLES = Arrays.asList(
            "KNOWLEDGE_BASES",
            "DOC_GENERIC",
            "DOC_BUILDING_INSPECTION",
            "DOC_DOCTOR_VISIT",
            "DOC_PROJECT_UPDATE",
            "DOC_SOCIAL_SERVICES_VISIT",
            "DOC_TRAFFIC_INCIDENT",
            "DOC_CUSTOM",
            "DOCUMENT_CHUNKS"
    );

    /** Subdirectory name used for raw BLOB files from DOCUMENT_FILES. */
    private static final String FILES_SUBDIR = "DOCUMENT_FILES";

    public static void main(String[] args) {
        String mode = "export";
        String jdbcUrl = null;
        String user = null;
        String password = null;
        String dir = "db2_export_data";

        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--mode":
                case "-m":
                    if (i + 1 < args.length) mode = args[++i].toLowerCase();
                    break;
                case "--url":
                case "-u":
                    if (i + 1 < args.length) jdbcUrl = args[++i];
                    break;
                case "--user":
                    if (i + 1 < args.length) user = args[++i];
                    break;
                case "--password":
                case "-p":
                    if (i + 1 < args.length) password = args[++i];
                    break;
                case "--dir":
                case "-d":
                    if (i + 1 < args.length) dir = args[++i];
                    break;
                case "--help":
                case "-h":
                    printHelp();
                    return;
            }
        }

        // Apply environment variables fallback
        String dbHost = getEnvOrDefault("DB2_HOST", "localhost");
        String dbPort = getEnvOrDefault("DB2_PORT", "50000");
        String dbName = getEnvOrDefault("DB2_DATABASE", "ragdb");
        if (jdbcUrl == null) {
            jdbcUrl = "jdbc:db2://" + dbHost + ":" + dbPort + "/" + dbName;
        }
        if (user == null) {
            user = getEnvOrDefault("DB2_USER", "db2inst1");
        }
        if (password == null) {
            password = getEnvOrDefault("DB2_PASSWORD", "passw0rd");
        }

        System.out.println("==================================================");
        System.out.println("IBM Db2 Vector Data Transfer Utility");
        System.out.println("Mode:      " + mode);
        System.out.println("JDBC URL:  " + jdbcUrl);
        System.out.println("User:      " + user);
        System.out.println("Directory: " + dir);
        System.out.println("==================================================");

        try {
            Class.forName("com.ibm.db2.jcc.DB2Driver");
        } catch (ClassNotFoundException e) {
            System.err.println("Error: Db2 JCC Driver not found on classpath: " + e.getMessage());
            System.exit(1);
        }

        // Pass JCC-specific properties that Liberty's properties.db2.jcc sets by default.
        // sendStringParametersAsUnicode=false makes VARCHAR bindings match what the
        // Liberty DataSource sends, which Db2 accepts for VECTOR(CAST(? AS VARCHAR(32000))).
        Properties connProps = new Properties();
        connProps.setProperty("user", user);
        connProps.setProperty("password", password);
        connProps.setProperty("sendStringParametersAsUnicode", "false");

        try (Connection conn = DriverManager.getConnection(jdbcUrl, connProps)) {
            File baseDir = new File(dir);
            if ("export".equals(mode)) {
                if (!baseDir.exists()) baseDir.mkdirs();
                exportAll(conn, baseDir);
            } else if ("import".equals(mode)) {
                if (!baseDir.exists()) {
                    System.err.println("Error: Import directory does not exist: " + dir);
                    System.exit(1);
                }
                importAll(conn, baseDir);
            } else if ("reset".equals(mode)) {
                int dim;
                try {
                    dim = Integer.parseInt(getEnvOrDefault("EMBEDDING_DIMENSION", "4096"));
                } catch (NumberFormatException e) {
                    dim = 4096;
                }
                resetSchema(conn, dim);
            } else {
                System.err.println("Unknown mode: " + mode + " (valid options: export, import, reset)");
                System.exit(1);
            }
        } catch (Exception e) {
            System.err.println("Operation failed: " + e.getMessage());
            e.printStackTrace();
            System.exit(1);
        }
    }

    private static String getEnvOrDefault(String key, String def) {
        String val = System.getenv(key);
        return (val != null && !val.isBlank()) ? val : def;
    }

    private static void printHelp() {
        System.out.println("Usage: java -cp <classpath> lab.aidemo.ingestion.db.Db2TransferCli [options]");
        System.out.println("Options:");
        System.out.println("  --mode, -m <export|import|reset>   Operation mode (default: export)");
        System.out.println("  --url, -u <jdbc-url>               Db2 JDBC URL (default: jdbc:db2://$DB2_HOST:$DB2_PORT/$DB2_DATABASE)");
        System.out.println("  --user <user>                      Db2 Username (default: $DB2_USER or db2inst1)");
        System.out.println("  --password, -p <pwd>               Db2 Password (default: $DB2_PASSWORD or passw0rd)");
        System.out.println("  --dir, -d <directory>              Output/Input directory for .jsonl files (default: db2_export_data)");
        System.out.println();
        System.out.println("Export layout:");
        System.out.println("  <dir>/<TABLE_NAME>.jsonl            -- scalar + vector columns");
        System.out.println("  <dir>/DOCUMENT_FILES.jsonl          -- DOCUMENT_FILES metadata (no CONTENT)");
        System.out.println("  <dir>/DOCUMENT_FILES/<document_id>  -- raw BLOB file for each document");
        System.out.println();
        System.out.println("Reset mode:");
        System.out.println("  Drops all tables, view and stored procedure, then recreates the schema.");
        System.out.println("  Vector dimension is read from $EMBEDDING_DIMENSION (default: 4096).");
    }

    // -------------------------------------------------------------------------
    // Export
    // -------------------------------------------------------------------------

    private static void exportAll(Connection conn, File baseDir) throws Exception {
        for (String table : JSONL_TABLES) {
            File outFile = new File(baseDir, table + ".jsonl");
            System.out.println("Exporting table " + table + " -> " + outFile.getName() + "...");
            int rowCount = exportTable(conn, table, outFile);
            System.out.println("  Exported " + rowCount + " rows.");
        }
        System.out.println("Exporting DOCUMENT_FILES (metadata + binary files)...");
        int fileCount = exportDocumentFiles(conn, baseDir);
        System.out.println("  Exported " + fileCount + " document files.");
        System.out.println("Export completed successfully.");
    }

    private static int exportTable(Connection conn, String table, File outFile) {
        int rows = 0;
        try {
            // Discover column names and types via metadata before building the SELECT.
            // - VECTOR columns:    wrapped with VECTOR_TO_CHAR(); getObject() returns a JCC
            //                      Clob-like object that Jackson cannot serialise.
            // - CLOB/LONGVARCHAR:  getObject() also returns a JCC Clob; use getString().
            // - TIMESTAMP columns: getObject() returns java.sql.Timestamp which Jackson
            //                      serialises as epoch-ms long; use getString() to get the
            //                      ISO string "2024-11-21 10:30:00.0" instead, which
            //                      Timestamp.valueOf() can parse back on import.
            List<String>  colNames     = new ArrayList<>();
            List<Boolean> isVector     = new ArrayList<>();
            List<Boolean> isClob       = new ArrayList<>();
            List<Boolean> isTimestamp  = new ArrayList<>();
            DatabaseMetaData dbMeta = conn.getMetaData();
            try (ResultSet cols = dbMeta.getColumns(null, null, table.toUpperCase(), "%")) {
                while (cols.next()) {
                    String colName  = cols.getString("COLUMN_NAME");
                    String typeName = cols.getString("TYPE_NAME");
                    int    dataType = cols.getInt("DATA_TYPE");
                    colNames.add(colName);
                    boolean vec  = "VECTOR".equalsIgnoreCase(typeName);
                    // CLOB = 2005, LONGVARCHAR = -1
                    boolean clob = !vec && (dataType == java.sql.Types.CLOB
                                        || dataType == java.sql.Types.LONGVARCHAR
                                        || "CLOB".equalsIgnoreCase(typeName));
                    // TIMESTAMP = 93
                    boolean ts   = !vec && !clob && (dataType == java.sql.Types.TIMESTAMP
                                        || "TIMESTAMP".equalsIgnoreCase(typeName));
                    isVector.add(vec);
                    isClob.add(clob);
                    isTimestamp.add(ts);
                }
            }
            if (colNames.isEmpty()) {
                System.out.println("  Notice: Table " + table + " not found or has no columns.");
                return 0;
            }

            // Build SELECT with VECTOR_TO_CHAR() for vector columns
            StringBuilder sql = new StringBuilder("SELECT ");
            for (int i = 0; i < colNames.size(); i++) {
                if (i > 0) sql.append(", ");
                if (isVector.get(i)) {
                    sql.append("VECTOR_TO_CHAR(").append(colNames.get(i)).append(") AS ").append(colNames.get(i));
                } else {
                    sql.append(colNames.get(i));
                }
            }
            sql.append(" FROM ").append(table);

            try (Statement stmt = conn.createStatement();
                 ResultSet rs = stmt.executeQuery(sql.toString());
                 BufferedWriter writer = new BufferedWriter(new FileWriter(outFile, false))) {

                while (rs.next()) {
                    Map<String, Object> rowMap = new LinkedHashMap<>();
                    for (int i = 0; i < colNames.size(); i++) {
                        String colName = colNames.get(i);
                        if (isVector.get(i)) {
                            // VECTOR_TO_CHAR returns "[f1,f2,...]"; parse to List<Float>
                            String vec = rs.getString(colName);
                            rowMap.put(colName, vec != null ? parseVectorString(vec) : null);
                        } else if (isClob.get(i)) {
                            // getString() materialises the CLOB as a plain Java String
                            rowMap.put(colName, rs.getString(colName));
                        } else if (isTimestamp.get(i)) {
                            // getString() gives "2024-11-21 10:30:00.0" — avoids epoch-ms long
                            rowMap.put(colName, rs.getString(colName));
                        } else {
                            rowMap.put(colName, rs.getObject(colName));
                        }
                    }
                    writer.write(MAPPER.writeValueAsString(rowMap));
                    writer.newLine();
                    rows++;
                }
            }
        } catch (SQLException e) {
            System.out.println("  Notice: Table " + table + " not present or error: " + e.getMessage());
        } catch (Exception e) {
            System.err.println("  Error writing to " + outFile.getName() + ": " + e.getMessage());
        }
        return rows;
    }

    /**
     * Parses a Db2 VECTOR_TO_CHAR string "[f1,f2,...]" into a List<Float>.
     */
    private static List<Float> parseVectorString(String vec) {
        // Strip surrounding brackets
        String inner = vec.trim();
        if (inner.startsWith("[")) inner = inner.substring(1);
        if (inner.endsWith("]")) inner = inner.substring(0, inner.length() - 1);
        String[] parts = inner.split(",");
        List<Float> result = new ArrayList<>(parts.length);
        for (String p : parts) {
            String t = p.trim();
            if (!t.isEmpty()) result.add(Float.parseFloat(t));
        }
        return result;
    }

    /**
     * Exports DOCUMENT_FILES: writes scalar metadata to DOCUMENT_FILES.jsonl and
     * streams each BLOB to DOCUMENT_FILES/<document_id> (original filename in metadata).
     */
    private static int exportDocumentFiles(Connection conn, File baseDir) throws Exception {
        File filesDir = new File(baseDir, FILES_SUBDIR);
        if (!filesDir.exists()) filesDir.mkdirs();

        File metaFile = new File(baseDir, FILES_SUBDIR + ".jsonl");
        int count = 0;

        String sql = "SELECT DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CONTENT, CREATED_AT FROM DOCUMENT_FILES";
        try (Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql);
             BufferedWriter writer = new BufferedWriter(new FileWriter(metaFile, false))) {

            while (rs.next()) {
                String documentId = rs.getString("DOCUMENT_ID");
                String filename   = rs.getString("FILENAME");
                String mimeType   = rs.getString("MIME_TYPE");
                long   fileSize   = rs.getLong("FILE_SIZE");
                Object createdAt  = rs.getObject("CREATED_AT");

                // Write metadata row (no CONTENT)
                Map<String, Object> meta = new LinkedHashMap<>();
                meta.put("DOCUMENT_ID", documentId);
                meta.put("FILENAME",    filename);
                meta.put("MIME_TYPE",   mimeType);
                meta.put("FILE_SIZE",   fileSize);
                meta.put("CREATED_AT",  createdAt);
                writer.write(MAPPER.writeValueAsString(meta));
                writer.newLine();

                // Stream BLOB to disk as <document_id> (filename kept in metadata)
                File blobFile = new File(filesDir, documentId);
                Blob blob = rs.getBlob("CONTENT");
                if (blob != null) {
                    try (InputStream in = blob.getBinaryStream();
                         FileOutputStream out = new FileOutputStream(blobFile)) {
                        in.transferTo(out);
                    } finally {
                        blob.free();
                    }
                }
                count++;
            }
        } catch (SQLException e) {
            System.out.println("  Notice: DOCUMENT_FILES table not present or error: " + e.getMessage());
        }
        return count;
    }

    // -------------------------------------------------------------------------
    // Import
    // -------------------------------------------------------------------------

    private static void importAll(Connection conn, File baseDir) throws Exception {
        // Delete in reverse dependency order to satisfy FK constraints, then insert
        // in forward order. This makes re-running import idempotent.
        List<String> reverseTables = new ArrayList<>(JSONL_TABLES);
        java.util.Collections.reverse(reverseTables);
        for (String table : reverseTables) {
            File inFile = new File(baseDir, table + ".jsonl");
            if (!inFile.exists()) continue;
            try (Statement st = conn.createStatement()) {
                st.execute("DELETE FROM " + table);
            }
        }
        // Also clear DOCUMENT_FILES if the export data is present
        File metaFile = new File(baseDir, FILES_SUBDIR + ".jsonl");
        File filesDir = new File(baseDir, FILES_SUBDIR);
        if (metaFile.exists() && filesDir.exists()) {
            try (Statement st = conn.createStatement()) {
                st.execute("DELETE FROM DOCUMENT_FILES");
            }
        }

        for (String table : JSONL_TABLES) {
            File inFile = new File(baseDir, table + ".jsonl");
            if (!inFile.exists()) {
                System.out.println("Skipping " + table + " (file " + inFile.getName() + " not found)");
                continue;
            }
            System.out.println("Importing table " + table + " <- " + inFile.getName() + "...");
            int count = importTable(conn, table, inFile);
            System.out.println("  Imported " + count + " rows.");
        }

        if (metaFile.exists() && filesDir.exists()) {
            System.out.println("Importing DOCUMENT_FILES <- " + metaFile.getName() + " + " + FILES_SUBDIR + "/...");
            int count = importDocumentFiles(conn, metaFile, filesDir);
            System.out.println("  Imported " + count + " document files.");
        } else {
            System.out.println("Skipping DOCUMENT_FILES (metadata file or files directory not found)");
        }

        System.out.println("Import completed successfully.");
    }

    private static int importTable(Connection conn, String table, File inFile) throws Exception {
        List<Map<String, Object>> batch = new ArrayList<>();
        int totalImported = 0;

        try (BufferedReader reader = new BufferedReader(new FileReader(inFile))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) continue;
                Map<String, Object> map = MAPPER.readValue(line, new TypeReference<>() {});
                batch.add(map);
                if (batch.size() >= 100) {
                    insertBatch(conn, table, batch);
                    totalImported += batch.size();
                    batch.clear();
                }
            }
            if (!batch.isEmpty()) {
                insertBatch(conn, table, batch);
                totalImported += batch.size();
                batch.clear();
            }
        }
        return totalImported;
    }

    /**
     * Imports DOCUMENT_FILES: reads metadata JSONL and streams each binary file
     * back into the CONTENT BLOB column.
     */
    private static int importDocumentFiles(Connection conn, File metaFile, File filesDir) throws Exception {
        // Omit CREATED_AT — it has DEFAULT CURRENT_TIMESTAMP NOT NULL.
        // Passing NULL explicitly violates the NOT NULL constraint; omitting the
        // column lets the database default fire automatically.
        String sql = "INSERT INTO DOCUMENT_FILES (DOCUMENT_ID, FILENAME, MIME_TYPE, FILE_SIZE, CONTENT) "
                   + "VALUES (?, ?, ?, ?, ?)";

        int count = 0;
        boolean origAuto = conn.getAutoCommit();
        conn.setAutoCommit(false);

        try (BufferedReader reader = new BufferedReader(new FileReader(metaFile));
             PreparedStatement ps = conn.prepareStatement(sql)) {

            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) continue;
                Map<String, Object> meta = MAPPER.readValue(line, new TypeReference<>() {});

                String documentId = (String) meta.get("DOCUMENT_ID");
                String filename   = (String) meta.get("FILENAME");
                String mimeType   = (String) meta.get("MIME_TYPE");
                Number fileSize   = (Number) meta.get("FILE_SIZE");

                File blobFile = new File(filesDir, documentId);
                if (!blobFile.exists()) {
                    System.out.println("  Warning: blob file not found for document_id=" + documentId + ", skipping.");
                    continue;
                }

                ps.setString(1, documentId);
                ps.setString(2, filename != null ? (filename.length() > 512 ? filename.substring(0, 512) : filename) : "");
                ps.setString(3, mimeType != null ? (mimeType.length() > 128 ? mimeType.substring(0, 128) : mimeType) : null);
                ps.setLong(4, fileSize != null ? fileSize.longValue() : blobFile.length());
                try (FileInputStream fis = new FileInputStream(blobFile)) {
                    ps.setBinaryStream(5, fis, blobFile.length());
                    ps.executeUpdate();
                }
                count++;

                // Commit every 10 files to bound memory usage
                if (count % 10 == 0) {
                    conn.commit();
                }
            }
            conn.commit();
        } catch (Exception e) {
            conn.rollback();
            throw e;
        } finally {
            conn.setAutoCommit(origAuto);
        }
        return count;
    }

    private static void insertBatch(Connection conn, String table, List<Map<String, Object>> rows) throws Exception {
        if (rows.isEmpty()) return;
        Map<String, Object> firstRow = rows.get(0);
        List<String> columns = new ArrayList<>(firstRow.keySet());

        StringBuilder sql = new StringBuilder("INSERT INTO ").append(table).append(" (");
        sql.append(String.join(", ", columns)).append(") VALUES (");

        for (int i = 0; i < columns.size(); i++) {
            if (i > 0) sql.append(", ");
            String col = columns.get(i);
            // Use a plain ? for EMBEDDING columns — Db2 performs an implicit cast from
            // CLOB to VECTOR when the parameter is bound as a DB2ConnectionlessClob.
            // Docs confirm: large VECTOR (>2041 FLOAT32 dims) is handled like CLOB.
            // Using VECTOR(?, ...) with a parameter marker causes SQLCODE=-171 regardless
            // of binding method; the implicit cast path avoids the function entirely.
            sql.append("?");
        }
        sql.append(")");

        boolean origAuto = conn.getAutoCommit();
        conn.setAutoCommit(false);
        try (PreparedStatement ps = conn.prepareStatement(sql.toString())) {
            for (Map<String, Object> row : rows) {
                for (int i = 0; i < columns.size(); i++) {
                    String col = columns.get(i);
                    Object val = row.get(col);
                    if (col.endsWith("EMBEDDING")) {
                        ps.setObject(i + 1, (String)val);
                    } else if (val == null) {
                        ps.setObject(i + 1, null);
                    } else if (val instanceof String str) {
                        // Detect Db2 timestamp strings ("yyyy-MM-dd HH:mm:ss.S") and
                        // convert to java.sql.Timestamp so JCC accepts them.
                        if (looksLikeTimestamp(str)) {
                            try {
                                ps.setTimestamp(i + 1, java.sql.Timestamp.valueOf(str));
                            } catch (IllegalArgumentException e) {
                                ps.setString(i + 1, truncateForColumn(col, str));
                            }
                        } else {
                            ps.setString(i + 1, truncateForColumn(col, str));
                        }
                    } else {
                        ps.setObject(i + 1, val);
                    }
                }
                ps.executeUpdate();
            }
            conn.commit();
        } catch (SQLException e) {
            conn.rollback();
            // Unpack any chained exceptions so the real cause is visible
            SQLException next = e;
            while (next != null) {
                System.err.println("  SQL error: [" + next.getSQLState() + "/" + next.getErrorCode() + "] " + next.getMessage());
                next = next.getNextException();
            }
            throw e;
        } catch (Exception e) {
            conn.rollback();
            throw e;
        } finally {
            conn.setAutoCommit(origAuto);
        }
    }

    /**
     * Returns true if the string looks like a Db2 TIMESTAMP value:
     * "yyyy-MM-dd HH:mm:ss" or "yyyy-MM-dd HH:mm:ss.S" (with optional fractional seconds).
     * Timestamp.valueOf() accepts exactly this format.
     */
    private static boolean looksLikeTimestamp(String s) {
        // Minimal check: "0000-00-00 00:00:00" = 19 chars, space at index 10
        return s.length() >= 19 && s.charAt(4) == '-' && s.charAt(7) == '-'
                && s.charAt(10) == ' ' && s.charAt(13) == ':' && s.charAt(16) == ':';
    }

    // -------------------------------------------------------------------------
    // Reset
    // -------------------------------------------------------------------------

    /**
     * Drops all application objects (view, tables, stored procedure) and recreates
     * the schema from scratch — equivalent to a fresh container start.
     *
     * <p>Drop order ensures referential integrity:
     * VIEW_ALL_DOCUMENTS → doc tables → DOCUMENT_CHUNKS → DOCUMENT_FILES → INSERT_CHUNK procedure.
     * Each DROP ignores "object does not exist" (SQLSTATE 42704 / -204) gracefully.
     */
    private static void resetSchema(Connection conn, int dim) throws SQLException {
        System.out.println("==================================================");
        System.out.println("Resetting Db2 schema (dimension=" + dim + ")...");
        System.out.println("==================================================");

        // ── 1. Drop view ────────────────────────────────────────────────────
        dropIgnoreNotExists(conn, "DROP VIEW VIEW_ALL_DOCUMENTS",           "VIEW_ALL_DOCUMENTS");

        // ── 2. Drop document tables (no FK dependencies between them) ───────
        dropIgnoreNotExists(conn, "DROP TABLE DOC_BUILDING_INSPECTION",     "DOC_BUILDING_INSPECTION");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_DOCTOR_VISIT",            "DOC_DOCTOR_VISIT");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_PROJECT_UPDATE",          "DOC_PROJECT_UPDATE");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_SOCIAL_SERVICES_VISIT",   "DOC_SOCIAL_SERVICES_VISIT");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_TRAFFIC_INCIDENT",        "DOC_TRAFFIC_INCIDENT");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_GENERIC",                 "DOC_GENERIC");
        dropIgnoreNotExists(conn, "DROP TABLE DOC_CUSTOM",                  "DOC_CUSTOM");
        dropIgnoreNotExists(conn, "DROP TABLE KNOWLEDGE_BASES",             "KNOWLEDGE_BASES");
        dropIgnoreNotExists(conn, "DROP TABLE EXPLORE_CHUNKS",              "EXPLORE_CHUNKS");
        dropIgnoreNotExists(conn, "DROP TABLE EXPLORE_DOCUMENTS",           "EXPLORE_DOCUMENTS");
        dropIgnoreNotExists(conn, "DROP TABLE EXPLORE_TRANSCRIPT_TRANSLATIONS", "EXPLORE_TRANSCRIPT_TRANSLATIONS");
        dropIgnoreNotExists(conn, "DROP TABLE EXPLORE_TRANSCRIPTS",          "EXPLORE_TRANSCRIPTS");

        // ── 3. Drop core tables ──────────────────────────────────────────────
        dropIgnoreNotExists(conn, "DROP TABLE DOCUMENT_CHUNKS",             "DOCUMENT_CHUNKS");
        dropIgnoreNotExists(conn, "DROP TABLE DOCUMENT_FILES",              "DOCUMENT_FILES");

        // ── 4. Drop stored procedure ─────────────────────────────────────────
        dropIgnoreNotExists(conn, "DROP PROCEDURE INSERT_CHUNK",            "INSERT_CHUNK");

        System.out.println("All objects dropped.");

        // ── 5. Recreate tables ───────────────────────────────────────────────
        System.out.println("Creating DOCUMENT_CHUNKS (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE DOCUMENT_CHUNKS (
                    ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_ID VARCHAR(36) NOT NULL,
                    CONTENT CLOB(1M) NOT NULL,
                    EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
                    METADATA CLOB(64K) NOT NULL,
                    CATEGORY VARCHAR(128),
                    FILENAME VARCHAR(512),
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """.formatted(dim));
        }
        System.out.println("Creating DOCUMENT_CHUNKS_DOCUMENT_ID_IDX...");
        try (Statement st = conn.createStatement()) {
            st.execute("CREATE INDEX DOCUMENT_CHUNKS_DOCUMENT_ID_IDX ON DOCUMENT_CHUNKS (DOCUMENT_ID)");
        }
        System.out.println("Creating DOCUMENT_CHUNKS_CATEGORY_IDX...");
        try (Statement st = conn.createStatement()) {
            st.execute("CREATE INDEX DOCUMENT_CHUNKS_CATEGORY_IDX ON DOCUMENT_CHUNKS (CATEGORY)");
        }

        System.out.println("Creating DOCUMENT_FILES...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE DOCUMENT_FILES (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    FILENAME VARCHAR(512) NOT NULL,
                    MIME_TYPE VARCHAR(128),
                    FILE_SIZE BIGINT NOT NULL,
                    CONTENT BLOB(100M) NOT NULL,
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """);
        }

        System.out.println("Creating DOC_GENERIC...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE DOC_GENERIC (
                    DOCUMENT_ID VARCHAR(36) NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME VARCHAR(256) NOT NULL,
                    CATEGORY VARCHAR(128),
                    METADATA CLOB(64K),
                    CREATED_AT TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """);
        }

        System.out.println("Creating DOC_BUILDING_INSPECTION (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        System.out.println("Creating DOC_DOCTOR_VISIT (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        System.out.println("Creating DOC_PROJECT_UPDATE (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        System.out.println("Creating DOC_SOCIAL_SERVICES_VISIT (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        System.out.println("Creating DOC_TRAFFIC_INCIDENT (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        System.out.println("Creating KNOWLEDGE_BASES...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE KNOWLEDGE_BASES (
                    ID               VARCHAR(64)  NOT NULL PRIMARY KEY,
                    SLUG             VARCHAR(64)  NOT NULL,
                    NAME             VARCHAR(256) NOT NULL,
                    DESCRIPTION      VARCHAR(1024),
                    STORED_CATEGORY  VARCHAR(64)  NOT NULL,
                    ICON             VARCHAR(64)  DEFAULT 'FolderKanban',
                    IS_SEEDED        SMALLINT     NOT NULL DEFAULT 0,
                    IS_SHARED        SMALLINT     NOT NULL DEFAULT 0,
                    CREATED_BY       VARCHAR(128),
                    CREATED_AT       TIMESTAMP    NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """);
        }

        System.out.println("Creating DOC_CUSTOM (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE DOC_CUSTOM (
                    DOCUMENT_ID        VARCHAR(36)   NOT NULL PRIMARY KEY,
                    DOCUMENT_NAME      VARCHAR(256)  NOT NULL,
                    KNOWLEDGE_BASE_ID  VARCHAR(64)   NOT NULL,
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
                    CREATED_AT         TIMESTAMP    NOT NULL DEFAULT CURRENT TIMESTAMP
                )
                """.formatted(dim));
        }

        System.out.println("Creating EXPLORE_DOCUMENTS...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """);
            st.execute("CREATE UNIQUE INDEX EXPLORE_DOCUMENTS_OWNER_HASH_UNQ ON EXPLORE_DOCUMENTS (OWNER, CONTENT_HASH)");
            st.execute("CREATE INDEX EXPLORE_DOCUMENTS_OWNER_IDX ON EXPLORE_DOCUMENTS (OWNER, LAST_OPENED_AT)");
        }

        System.out.println("Creating EXPLORE_TRANSCRIPTS...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """);
            st.execute("CREATE UNIQUE INDEX EXPLORE_TRANSCRIPTS_OWNER_HASH_UNQ ON EXPLORE_TRANSCRIPTS (OWNER, CONTENT_HASH)");
            st.execute("CREATE INDEX EXPLORE_TRANSCRIPTS_OWNER_IDX ON EXPLORE_TRANSCRIPTS (OWNER, LAST_OPENED_AT)");
        }

        System.out.println("Creating EXPLORE_TRANSCRIPT_TRANSLATIONS...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """);
            st.execute("CREATE UNIQUE INDEX EXPLORE_TRANS_TRANS_UNQ ON EXPLORE_TRANSCRIPT_TRANSLATIONS (TRANSCRIPT_ID, TARGET_LANGUAGE, FORMAT)");
            st.execute("CREATE INDEX EXPLORE_TRANS_TRANS_OWNER_IDX ON EXPLORE_TRANSCRIPT_TRANSLATIONS (OWNER, TRANSCRIPT_ID)");
        }

        System.out.println("Creating EXPLORE_CHUNKS (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
                CREATE TABLE EXPLORE_CHUNKS (
                    CHUNK_ID     VARCHAR(36)  NOT NULL PRIMARY KEY,
                    DOCUMENT_ID  VARCHAR(36)  NOT NULL,
                    CHUNK_INDEX  INTEGER      NOT NULL,
                    CONTENT      CLOB(1M)     NOT NULL,
                    HEADINGS     VARCHAR(2048),
                    PAGES        VARCHAR(256),
                    EMBEDDING    VECTOR(%d, FLOAT32) NOT NULL
                )
                """.formatted(dim));
            st.execute("CREATE INDEX EXPLORE_CHUNKS_DOCUMENT_ID_IDX ON EXPLORE_CHUNKS (DOCUMENT_ID)");
        }

        // ── 6. Recreate stored procedure ─────────────────────────────────────
        System.out.println("Creating stored procedure INSERT_CHUNK (vector dimension " + dim + ")...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """.formatted(dim));
        }

        // ── 7. Recreate view ─────────────────────────────────────────────────
        System.out.println("Creating VIEW_ALL_DOCUMENTS...");
        try (Statement st = conn.createStatement()) {
            st.execute("""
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
                """);
        }

        System.out.println("Schema reset completed successfully.");
    }

    /**
     * Executes a DROP DDL statement and silently ignores "object does not exist" errors.
     * Db2 reports these as SQLSTATE 42704 (error code -204).
     */
    private static void dropIgnoreNotExists(Connection conn, String ddl, String objectName) {
        System.out.println("Dropping " + objectName + "...");
        try (Statement st = conn.createStatement()) {
            st.execute(ddl);
        } catch (SQLException e) {
            // SQLSTATE 42704 = object not defined; -204 = IBM-specific equivalent
            if ("42704".equals(e.getSQLState()) || e.getErrorCode() == -204) {
                System.out.println("  (does not exist, skipping)");
            } else {
                // Re-throw unexpected errors as unchecked to surface them
                throw new RuntimeException("Failed to drop " + objectName + ": " + e.getMessage(), e);
            }
        }
    }

    private static String truncateForColumn(String col, String val) {
        if (val == null) return null;
        if ("SUMMARY".equalsIgnoreCase(col)) {
            return val.length() > 1024 ? val.substring(0, 1024) : val;
        }
        if ("TITLE".equalsIgnoreCase(col) || "ADDRESS".equalsIgnoreCase(col) || "PRIMARY_MATERIALS".equalsIgnoreCase(col)
                || "WEATHER_CONDITIONS".equalsIgnoreCase(col) || "ROAD_CONDITIONS".equalsIgnoreCase(col) || "PROJECT_TITLE".equalsIgnoreCase(col)) {
            return val.length() > 512 ? val.substring(0, 512) : val;
        }
        if ("DOCUMENT_NAME".equalsIgnoreCase(col) || "LOCATION".equalsIgnoreCase(col) || "COMPANY_NAME".equalsIgnoreCase(col)) {
            return val.length() > 256 ? val.substring(0, 256) : val;
        }
        if ("DOCUMENT_ID".equalsIgnoreCase(col)) {
            return val.length() > 36 ? val.substring(0, 36) : val;
        }
        // KNOWLEDGE_BASES columns
        if ("NAME".equalsIgnoreCase(col)) {
            return val.length() > 256 ? val.substring(0, 256) : val;
        }
        if ("DESCRIPTION".equalsIgnoreCase(col) || "KEYWORDS".equalsIgnoreCase(col)) {
            return val.length() > 1024 ? val.substring(0, 1024) : val;
        }
        if ("SLUG".equalsIgnoreCase(col) || "STORED_CATEGORY".equalsIgnoreCase(col)
                || "ICON".equalsIgnoreCase(col) || "KNOWLEDGE_BASE_ID".equalsIgnoreCase(col)) {
            return val.length() > 64 ? val.substring(0, 64) : val;
        }
        // DOC_CUSTOM columns
        if ("AUTHOR_NAMES".equalsIgnoreCase(col) || "ORGANIZATIONS".equalsIgnoreCase(col)
                || "PERSONS_MENTIONED".equalsIgnoreCase(col)) {
            return val.length() > 512 ? val.substring(0, 512) : val;
        }
        if ("DOCUMENT_TYPE".equalsIgnoreCase(col) || "REFERENCE_NUMBER".equalsIgnoreCase(col)
                || "CREATED_BY".equalsIgnoreCase(col)) {
            return val.length() > 128 ? val.substring(0, 128) : val;
        }
        if ("LANGUAGE".equalsIgnoreCase(col) || "CONTENT_DATE".equalsIgnoreCase(col)
                || "END_DATE".equalsIgnoreCase(col)) {
            return val.length() > 32 ? val.substring(0, 32) : val;
        }
        return val;
    }

}
