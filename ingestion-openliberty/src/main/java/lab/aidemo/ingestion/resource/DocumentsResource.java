package lab.aidemo.ingestion.resource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lab.aidemo.ingestion.classifier.Classifier;
import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.docling.DoclingClient;
import lab.aidemo.ingestion.docling.DoclingChunker;
import lab.aidemo.ingestion.docling.DoclingException;
import lab.aidemo.ingestion.embedding.OllamaEmbeddingClient;
import lab.aidemo.ingestion.model.BuildingInspectionMetadata;
import lab.aidemo.ingestion.model.ChunkDetail;
import lab.aidemo.ingestion.model.ChunkDetailResponse;
import lab.aidemo.ingestion.model.ChunkRecord;
import lab.aidemo.ingestion.model.ChunkSummary;
import lab.aidemo.ingestion.model.ChunkSummaryResponse;
import lab.aidemo.ingestion.model.DeleteResponse;
import lab.aidemo.ingestion.model.DocChunk;
import lab.aidemo.ingestion.model.DoctorVisitMetadata;
import lab.aidemo.ingestion.model.DocumentDetailResponse;
import lab.aidemo.ingestion.model.DocumentFile;
import lab.aidemo.ingestion.model.DocumentSummary;
import lab.aidemo.ingestion.model.DocumentSummaryResponse;
import lab.aidemo.ingestion.model.ErrorResponse;
import lab.aidemo.ingestion.model.GenericDocumentRecord;
import lab.aidemo.ingestion.model.IngestResponse;
import lab.aidemo.ingestion.model.ProjectUpdateMetadata;
import lab.aidemo.ingestion.model.SocialServicesVisitMetadata;
import lab.aidemo.ingestion.model.TrafficIncidentMetadata;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.FormParam;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.EntityPart;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.net.URLConnection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * JAX-RS resource exposing endpoints for managing ingested documents and chunks.
 */
@Path("/documents")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
public class DocumentsResource {

    private static final Logger LOG = Logger.getLogger(DocumentsResource.class.getName());

    @Inject
    private Db2Store db2Store;

    @Inject
    private DoclingClient doclingClient;

    @Inject
    private DoclingChunker doclingChunker;

    @Inject
    private Classifier classifier;

    @Inject
    private OllamaEmbeddingClient embeddingClient;

    private final ObjectMapper objectMapper = new ObjectMapper();

    // =========================================================================
    // POST /documents/extract-text
    // =========================================================================

    /** Minimal response record for the extract-text endpoint. */
    public record ExtractTextResponse(String text) {}

    /**
     * Extracts and returns all text from an uploaded document without persisting anything.
     * Runs Docling conversion and chunking, then joins all chunk texts with {@code \n}.
     *
     * @param filePart the uploaded file as a multipart EntityPart
     * @return 200 with {@code { "text": "..." }}, 400 if file is missing, 422 on extraction error
     */
    @POST
    @Path("/extract-text")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response extractText(@FormParam("file") EntityPart filePart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String filename = filePart.getFileName().orElse("unknown");
        byte[] fileBytes = filePart.getContent().readAllBytes();

        JsonNode docJson;
        try {
            docJson = doclingClient.convert(fileBytes, filename);
        } catch (DoclingException e) {
            LOG.log(Level.WARNING, "Docling extraction failed for: " + filename, e);
            return Response.status(422)
                    .entity(new ErrorResponse("Document extraction failed: " + e.getMessage()))
                    .build();
        }

        List<DocChunk> chunks = doclingChunker.chunk(docJson);
        if (chunks.isEmpty()) {
            return Response.status(422)
                    .entity(new ErrorResponse("No text could be extracted from the document"))
                    .build();
        }

        String text = chunks.stream().map(DocChunk::text).collect(java.util.stream.Collectors.joining("\n"));
        return Response.ok(new ExtractTextResponse(text)).build();
    }

    // =========================================================================
    // POST /documents/ingest
    // =========================================================================

    /**
     * Ingests a document file: extracts text, classifies, embeds, and stores chunks.
     *
     * @param classification optional classification hint — {@code null}, a category name, or {@code "llm"}
     * @param filePart       the uploaded file as a multipart EntityPart
     * @return 201 with {@link IngestResponse}, 422 on extraction error, 502 on embedding error
     */
    @POST
    @Path("/ingest")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestDocument(
            @QueryParam("classification") String classification,
            @FormParam("file") EntityPart filePart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        // 1. Read filename and bytes
        String filename = filePart.getFileName().orElse("unknown");
        byte[] fileBytes = filePart.getContent().readAllBytes();

        // 2. Extract document with Docling
        JsonNode docJson;
        try {
            docJson = doclingClient.convert(fileBytes, filename);
        } catch (DoclingException e) {
            LOG.log(Level.WARNING, "Docling extraction failed for: " + filename, e);
            return Response.status(422)
                    .entity(new ErrorResponse("Document extraction failed: " + e.getMessage()))
                    .build();
        }

        // 3. Chunk the document
        List<DocChunk> chunks = doclingChunker.chunk(docJson);
        if (chunks.isEmpty()) {
            return Response.status(422)
                    .entity(new ErrorResponse("No text could be extracted from the document"))
                    .build();
        }

        // 4. Classify
        String textSample = chunks.get(0).text();
        if (textSample.length() > 1000) {
            textSample = textSample.substring(0, 1000);
        }
        String category = classifier.classify(textSample, classification);

        // 5. Embed all chunks
        List<String> texts = chunks.stream().map(DocChunk::text).toList();
        List<List<Double>> embeddings;
        try {
            embeddings = embeddingClient.embed(texts);
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "Embedding failed for: " + filename, e);
            return Response.status(502)
                    .entity(new ErrorResponse("Embedding service error: " + e.getMessage()))
                    .build();
        }

        if (embeddings.size() != chunks.size()) {
            return Response.status(502)
                    .entity(new ErrorResponse(
                            "Embedding count mismatch: expected " + chunks.size() + ", got " + embeddings.size()))
                    .build();
        }

        // 6. Build ChunkRecords
        String documentId = UUID.randomUUID().toString();
        List<ChunkRecord> records = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) {
            DocChunk chunk = chunks.get(i);
            List<Double> embedding = embeddings.get(i);
            Map<String, Object> metadata = new HashMap<>();
            metadata.put("filename", filename);
            metadata.put("category", category);
            metadata.put("chunk_index", chunk.chunkIndex());
            metadata.put("pages", chunk.pages());
            metadata.put("headings", chunk.headings());
            records.add(new ChunkRecord(documentId, chunk.text(), embedding, metadata));
        }

        // 7. Persist chunks and parent DOC_GENERIC row
        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertGenericDocument(new GenericDocumentRecord(documentId, filename, category, Map.of()));
            db2Store.insertChunks(records);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for: " + filename, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        // 8. Respond
        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, category, records.size()))
                .build();
    }

    // =========================================================================
    // POST /documents/ingest/building-inspection
    // =========================================================================

    @POST
    @Path("/ingest/building-inspection")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestBuildingInspection(
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String metadataJson = metadataPart != null ? new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8) : "{}";
        BuildingInspectionMetadata meta;
        try {
            meta = objectMapper.readValue(metadataJson, BuildingInspectionMetadata.class);
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Invalid metadata JSON: " + e.getMessage()))
                    .build();
        }

        String filename = filePart.getFileName().orElse(meta.document() != null ? meta.document() : "building_inspection.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        String documentId = UUID.randomUUID().toString();

        List<ChunkRecord> chunkRecords = processAndEmbedChunks(fileBytes, filename, documentId, "building_inspection");
        if (chunkRecords.isEmpty()) {
            return Response.status(422).entity(new ErrorResponse("No chunks extracted")).build();
        }

        // Embed metadata text
        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertBuildingInspection(documentId, meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for building inspection: " + filename, e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }

        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, "building_inspection", chunkRecords.size()))
                .build();
    }

    // =========================================================================
    // POST /documents/ingest/doctor-visit
    // =========================================================================

    @POST
    @Path("/ingest/doctor-visit")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestDoctorVisit(
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String metadataJson = metadataPart != null ? new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8) : "{}";
        DoctorVisitMetadata meta;
        try {
            meta = objectMapper.readValue(metadataJson, DoctorVisitMetadata.class);
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Invalid metadata JSON: " + e.getMessage()))
                    .build();
        }

        String filename = filePart.getFileName().orElse(meta.document() != null ? meta.document() : "doctor_visit.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        String documentId = UUID.randomUUID().toString();

        List<ChunkRecord> chunkRecords = processAndEmbedChunks(fileBytes, filename, documentId, "doctor_visit");
        if (chunkRecords.isEmpty()) {
            return Response.status(422).entity(new ErrorResponse("No chunks extracted")).build();
        }

        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertDoctorVisit(documentId, meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for doctor visit: " + filename, e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }

        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, "doctor_visit", chunkRecords.size()))
                .build();
    }

    // =========================================================================
    // POST /documents/ingest/project-update
    // =========================================================================

    @POST
    @Path("/ingest/project-update")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestProjectUpdate(
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String metadataJson = metadataPart != null ? new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8) : "{}";
        ProjectUpdateMetadata meta;
        try {
            meta = objectMapper.readValue(metadataJson, ProjectUpdateMetadata.class);
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Invalid metadata JSON: " + e.getMessage()))
                    .build();
        }

        String filename = filePart.getFileName().orElse(meta.document() != null ? meta.document() : "project_update.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        String documentId = UUID.randomUUID().toString();

        List<ChunkRecord> chunkRecords = processAndEmbedChunks(fileBytes, filename, documentId, "project_update");
        if (chunkRecords.isEmpty()) {
            return Response.status(422).entity(new ErrorResponse("No chunks extracted")).build();
        }

        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertProjectUpdate(documentId, meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for project update: " + filename, e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }

        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, "project_update", chunkRecords.size()))
                .build();
    }

    // =========================================================================
    // POST /documents/ingest/social-services-visit
    // =========================================================================

    @POST
    @Path("/ingest/social-services-visit")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestSocialServicesVisit(
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String metadataJson = metadataPart != null ? new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8) : "{}";
        SocialServicesVisitMetadata meta;
        try {
            meta = objectMapper.readValue(metadataJson, SocialServicesVisitMetadata.class);
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Invalid metadata JSON: " + e.getMessage()))
                    .build();
        }

        String filename = filePart.getFileName().orElse(meta.document() != null ? meta.document() : "social_services_visit.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        String documentId = UUID.randomUUID().toString();

        List<ChunkRecord> chunkRecords = processAndEmbedChunks(fileBytes, filename, documentId, "social_services_visit");
        if (chunkRecords.isEmpty()) {
            return Response.status(422).entity(new ErrorResponse("No chunks extracted")).build();
        }

        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertSocialServicesVisit(documentId, meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for social services visit: " + filename, e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }

        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, "social_services_visit", chunkRecords.size()))
                .build();
    }

    // =========================================================================
    // POST /documents/ingest/traffic-incident
    // =========================================================================

    @POST
    @Path("/ingest/traffic-incident")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestTrafficIncident(
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String metadataJson = metadataPart != null ? new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8) : "{}";
        TrafficIncidentMetadata meta;
        try {
            meta = objectMapper.readValue(metadataJson, TrafficIncidentMetadata.class);
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Invalid metadata JSON: " + e.getMessage()))
                    .build();
        }

        String filename = filePart.getFileName().orElse(meta.document() != null ? meta.document() : "traffic_incident.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        String documentId = UUID.randomUUID().toString();

        List<ChunkRecord> chunkRecords = processAndEmbedChunks(fileBytes, filename, documentId, "traffic_incident");
        if (chunkRecords.isEmpty()) {
            return Response.status(422).entity(new ErrorResponse("No chunks extracted")).build();
        }

        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertTrafficIncident(documentId, meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for traffic incident: " + filename, e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }

        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, "traffic_incident", chunkRecords.size()))
                .build();
    }

    // -------------------------------------------------------------------------
    // Helper Methods
    // -------------------------------------------------------------------------

    private List<ChunkRecord> processAndEmbedChunks(byte[] fileBytes, String filename, String documentId, String category) throws Exception {
        JsonNode docJson;
        try {
            docJson = doclingClient.convert(fileBytes, filename);
        } catch (DoclingException e) {
            LOG.log(Level.WARNING, "Docling extraction failed for: " + filename, e);
            return List.of();
        }

        List<DocChunk> chunks = doclingChunker.chunk(docJson);
        if (chunks.isEmpty()) {
            return List.of();
        }

        List<String> texts = chunks.stream().map(DocChunk::text).toList();
        List<List<Double>> embeddings = embeddingClient.embed(texts);

        List<ChunkRecord> records = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) {
            DocChunk chunk = chunks.get(i);
            List<Double> embedding = embeddings.get(i);
            Map<String, Object> metadata = new HashMap<>();
            metadata.put("filename", filename);
            metadata.put("category", category);
            metadata.put("chunk_index", chunk.chunkIndex());
            metadata.put("pages", chunk.pages());
            metadata.put("headings", chunk.headings());
            records.add(new ChunkRecord(documentId, chunk.text(), embedding, metadata));
        }
        return records;
    }

    private List<Double> embedMetadataText(String metaText, String filename) {
        if (metaText == null || metaText.isBlank()) {
            metaText = filename;
        }
        try {
            List<List<Double>> res = embeddingClient.embed(List.of(metaText));
            if (!res.isEmpty()) {
                return res.get(0);
            }
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Failed to embed metadata text for: " + filename, e);
        }
        return List.of();
    }

    private String determineMimeType(EntityPart filePart, String filename) {
        if (filePart != null && filePart.getMediaType() != null) {
            String rawType = filePart.getMediaType().toString();
            if (!MediaType.APPLICATION_OCTET_STREAM.equalsIgnoreCase(rawType) && !MediaType.WILDCARD.equals(rawType)) {
                return rawType;
            }
        }
        if (filename != null) {
            String lower = filename.toLowerCase();
            if (lower.endsWith(".pdf")) return "application/pdf";
            if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown";
            if (lower.endsWith(".txt")) return "text/plain";
            if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
            if (lower.endsWith(".json")) return "application/json";

            String guessed = URLConnection.guessContentTypeFromName(filename);
            if (guessed != null) {
                return guessed;
            }
        }
        return MediaType.APPLICATION_OCTET_STREAM;
    }

    // =========================================================================
    // GET /documents
    // =========================================================================

    /**
     * Lists summaries of all stored documents, optionally filtered by category or filename.
     * When filename is specified, looks up matching documents from DOCUMENT_FILES and associated metadata.
     *
     * @param category          optional category filter query param (e.g. "building_inspection").
     *                          When omitted or blank, all documents are returned.
     * @param filename          optional filename filter query param.
     * @param includeEmbeddings optional flag (default false) to include metadata vector embeddings.
     */
    @GET
    public Response listDocuments(
            @QueryParam("category") String category,
            @QueryParam("filename") String filename,
            @QueryParam("include_embeddings") @DefaultValue("false") boolean includeEmbeddings) {
        try {
            List<DocumentSummary> docs;
            if (filename != null && !filename.isBlank()) {
                docs = db2Store.findDocumentsByFilename(filename.trim(), includeEmbeddings);
            } else {
                docs = db2Store.listDocuments(category);
            }

            List<DocumentSummaryResponse> response = docs.stream()
                    .map(d -> new DocumentSummaryResponse(
                            d.documentId(),
                            d.filename(),
                            d.category(),
                            d.chunkCount(),
                            d.createdAt(),
                            d.mimeType(),
                            d.fileSize(),
                            d.title(),
                            d.summary(),
                            d.typedMetadata()
                    ))
                    .toList();
            return Response.ok(response).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list documents", e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /documents/{document_id}/file
    // =========================================================================

    /**
     * Downloads/retrieves the raw stored source document file.
     */
    @GET
    @Path("/{document_id}/file")
    @Produces(MediaType.WILDCARD)
    public Response getDocumentFile(@PathParam("document_id") String documentId) {
        try {
            Optional<DocumentFile> fileOpt = db2Store.getDocumentFile(documentId);
            if (fileOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .type(MediaType.APPLICATION_JSON)
                        .entity(new ErrorResponse("Source document file not found: " + documentId))
                        .build();
            }

            DocumentFile docFile = fileOpt.get();
            String mimeType = docFile.mimeType() != null && !docFile.mimeType().isBlank()
                    ? docFile.mimeType()
                    : MediaType.APPLICATION_OCTET_STREAM;

            return Response.ok(docFile.content(), mimeType)
                    .header("Content-Disposition", ContentDispositions.of("attachment", docFile.filename()))
                    .header("Content-Length", docFile.fileSize())
                    .build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to retrieve source document file: " + documentId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .type(MediaType.APPLICATION_JSON)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /documents/{document_id}
    // =========================================================================

    /**
     * Returns full metadata for a single document: base fields, file info, and typed metadata.
     */
    @GET
    @Path("/{document_id}")
    public Response getDocument(@PathParam("document_id") String documentId) {
        try {
            java.util.Map<String, Object> detail = db2Store.getDocumentDetail(documentId);
            if (detail == null) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Document not found: " + documentId))
                        .build();
            }

            @SuppressWarnings("unchecked")
            java.util.Map<String, Object> typedMeta =
                    (java.util.Map<String, Object>) detail.get("typed_metadata");

            DocumentDetailResponse response = new DocumentDetailResponse(
                    (String)  detail.get("document_id"),
                    (String)  detail.get("filename"),
                    (String)  detail.get("category"),
                    (Integer) detail.get("chunk_count"),
                    (String)  detail.get("created_at"),
                    (String)  detail.get("mime_type"),
                    (Long)    detail.get("file_size"),
                    (String)  detail.get("file_created_at"),
                    typedMeta
            );
            return Response.ok(response).build();
        } catch (java.sql.SQLException e) {
            LOG.log(Level.SEVERE, "Failed to get document: " + documentId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // DELETE /documents/{document_id}
    // =========================================================================

    /**
     * Deletes a document and its associated chunks by ID.
     */
    @DELETE
    @Path("/{document_id}")
    public Response deleteDocument(@PathParam("document_id") String documentId) {
        try {
            int deletedCount = db2Store.deleteDocument(documentId);
            if (deletedCount == 0) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Document not found: " + documentId))
                        .build();
            }
            return Response.ok(new DeleteResponse(documentId, deletedCount)).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to delete document: " + documentId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /documents/{document_id}/chunks
    // =========================================================================

    /**
     * Lists chunk summaries for a given document.
     */
    @GET
    @Path("/{document_id}/chunks")
    public Response listChunks(@PathParam("document_id") String documentId) {
        try {
            List<ChunkSummary> chunks = db2Store.listChunks(documentId);
            if (chunks.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Document not found or has no chunks: " + documentId))
                        .build();
            }
            List<ChunkSummaryResponse> response = chunks.stream()
                    .map(c -> new ChunkSummaryResponse(
                            c.chunkId(),
                            c.chunkIndex(),
                            c.pages(),
                            c.headings(),
                            c.contentPreview(),
                            c.content(),
                            c.createdAt()
                    ))
                    .toList();
            return Response.ok(response).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list chunks for document: " + documentId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /documents/{document_id}/chunks/{chunk_id}
    // =========================================================================

    /**
     * Retrieves full detail of a specific chunk.
     */
    @GET
    @Path("/{document_id}/chunks/{chunk_id}")
    public Response getChunk(
            @PathParam("document_id") String documentId,
            @PathParam("chunk_id") String chunkId) {
        try {
            Optional<ChunkDetail> chunkOpt = db2Store.getChunk(documentId, chunkId);
            if (chunkOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Chunk not found: " + chunkId))
                        .build();
            }
            ChunkDetail c = chunkOpt.get();
            ChunkDetailResponse response = new ChunkDetailResponse(
                    c.chunkId(),
                    c.documentId(),
                    c.content(),
                    c.metadata(),
                    c.createdAt()
            );
            return Response.ok(response).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to get chunk " + chunkId + " for doc " + documentId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }
}
