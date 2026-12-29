package lab.aidemo.ingestion.resource;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.docling.DoclingChunker;
import lab.aidemo.ingestion.docling.DoclingClient;
import lab.aidemo.ingestion.docling.DoclingException;
import lab.aidemo.ingestion.embedding.OllamaEmbeddingClient;
import lab.aidemo.ingestion.model.ChunkRecord;
import lab.aidemo.ingestion.model.CustomDocumentMetadata;
import lab.aidemo.ingestion.model.DocChunk;
import lab.aidemo.ingestion.model.ErrorResponse;
import lab.aidemo.ingestion.model.IngestResponse;
import lab.aidemo.ingestion.model.KnowledgeBaseRecord;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.FormParam;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.json.bind.annotation.JsonbProperty;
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
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * JAX-RS resource class for managing Knowledge Bases and handling their ingestion.
 */
@Path("/knowledge-bases")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
public class KnowledgeBasesResource {

    private static final Logger LOG = Logger.getLogger(KnowledgeBasesResource.class.getName());

    @Inject
    private Db2Store db2Store;

    @Inject
    private DoclingClient doclingClient;

    @Inject
    private DoclingChunker doclingChunker;

    @Inject
    private OllamaEmbeddingClient ollamaEmbeddingClient;

    @Inject
    private AppConfig config;

    private final ObjectMapper objectMapper = new ObjectMapper();

    public record CreateKnowledgeBaseRequest(
            @JsonProperty("name") String name,
            @JsonProperty("slug") String slug,
            @JsonProperty("description") String description,
            @JsonProperty("icon") String icon,
            @JsonProperty("is_shared") @JsonbProperty("is_shared") Boolean isShared,
            @JsonProperty("created_by") @JsonbProperty("created_by") String createdBy
    ) {}

    public record DeleteKnowledgeBaseResponse(
            boolean deleted
    ) {}

    // =========================================================================
    // GET /knowledge-bases
    // =========================================================================
    @GET
    public Response listKnowledgeBases(@QueryParam("user") String user) {
        try {
            List<KnowledgeBaseRecord> records = db2Store.listKnowledgeBases(user);
            return Response.ok(records).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list knowledge bases", e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // POST /knowledge-bases
    // =========================================================================
    @POST
    @Consumes(MediaType.APPLICATION_JSON)
    public Response createKnowledgeBase(CreateKnowledgeBaseRequest req) {
        if (req == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing request body"))
                    .build();
        }

        if (req.name() == null || req.name().isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Name is required"))
                    .build();
        }

        if (req.slug() == null || req.slug().isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Slug is required"))
                    .build();
        }

        if (!req.slug().matches("^[a-z0-9-]+$")) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Slug must match ^[a-z0-9-]+$"))
                    .build();
        }

        String storedCategory = req.slug().replace("-", "_");
        String id = UUID.randomUUID().toString();
        String icon = (req.icon() == null || req.icon().isBlank()) ? "FolderKanban" : req.icon();
        boolean isShared = req.isShared() != null && req.isShared();
        String createdBy = req.createdBy();

        try {
            db2Store.insertKnowledgeBase(new KnowledgeBaseRecord(id, req.slug(), req.name(), req.description(), storedCategory, icon, false, isShared, createdBy, null));
            
            Optional<KnowledgeBaseRecord> created = db2Store.getKnowledgeBase(id);
            if (created.isPresent()) {
                return Response.status(Response.Status.CREATED).entity(created.get()).build();
            } else {
                return Response.status(Response.Status.CREATED)
                        .entity(new KnowledgeBaseRecord(id, req.slug(), req.name(), req.description(), storedCategory, icon, false, isShared, createdBy, null))
                        .build();
            }
        } catch (SQLException e) {
            if ("23505".equals(e.getSQLState())) {
                return Response.status(Response.Status.CONFLICT)
                        .entity(new ErrorResponse("slug or category already exists"))
                        .build();
            }
            LOG.log(Level.SEVERE, "Failed to insert knowledge base: " + req.slug(), e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /knowledge-bases/{id}
    // =========================================================================
    @GET
    @Path("/{id}")
    public Response getKnowledgeBase(@PathParam("id") String id) {
        try {
            Optional<KnowledgeBaseRecord> kb = db2Store.getKnowledgeBase(id);
            if (kb.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Knowledge base not found"))
                        .build();
            }
            return Response.ok(kb.get()).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to get knowledge base: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // DELETE /knowledge-bases/{id}
    // =========================================================================
    @DELETE
    @Path("/{id}")
    public Response deleteKnowledgeBase(@PathParam("id") String id) {
        try {
            int rowsDeleted = db2Store.deleteKnowledgeBase(id);
            if (rowsDeleted == 0) {
                Optional<KnowledgeBaseRecord> kb = db2Store.getKnowledgeBase(id);
                if (kb.isPresent()) {
                    if (kb.get().isSeeded()) {
                        return Response.status(Response.Status.FORBIDDEN)
                                .entity(new ErrorResponse("Cannot delete seeded knowledge base"))
                                .build();
                    }
                }
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Knowledge base not found"))
                        .build();
            }
            return Response.ok(new DeleteKnowledgeBaseResponse(true)).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to delete knowledge base: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // POST /knowledge-bases/{id}/ingest
    // =========================================================================
    @POST
    @Path("/{id}/ingest")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response ingestDocument(
            @PathParam("id") String id,
            @FormParam("file") EntityPart filePart,
            @FormParam("metadata") EntityPart metadataPart) throws Exception {

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        // 1. Resolve KB
        KnowledgeBaseRecord kb;
        try {
            Optional<KnowledgeBaseRecord> kbOpt = db2Store.getKnowledgeBase(id);
            if (kbOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Knowledge base not found"))
                        .build();
            }
            kb = kbOpt.get();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Database error looking up knowledge base: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        // 2. Read filename + bytes
        String filename = filePart.getFileName().orElse("document.md");
        byte[] fileBytes = filePart.getContent().readAllBytes();

        // 3. Parse metadata JSON
        CustomDocumentMetadata meta;
        if (metadataPart != null) {
            try {
                String metadataJson = new String(metadataPart.getContent().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                meta = objectMapper.readValue(metadataJson, CustomDocumentMetadata.class);
            } catch (Exception e) {
                LOG.log(Level.WARNING, "Failed to parse metadata JSON for: " + filename, e);
                meta = CustomDocumentMetadata.empty();
            }
        } else {
            meta = CustomDocumentMetadata.empty();
        }
        if (meta == null) {
            meta = CustomDocumentMetadata.empty();
        }

        // 4. Generate documentId
        String documentId = UUID.randomUUID().toString();

        // 5. Convert using Docling
        JsonNode docJson;
        try {
            docJson = doclingClient.convert(fileBytes, filename);
        } catch (DoclingException e) {
            LOG.log(Level.WARNING, "Docling extraction failed for: " + filename, e);
            return Response.status(422)
                    .entity(new ErrorResponse("Document extraction failed: " + e.getMessage()))
                    .build();
        }

        // 6. Chunk using DoclingChunker
        List<DocChunk> chunks = doclingChunker.chunk(docJson);
        if (chunks == null || chunks.isEmpty()) {
            return Response.status(422)
                    .entity(new ErrorResponse("No chunks extracted"))
                    .build();
        }

        // 7. Embed chunks
        List<String> texts = chunks.stream().map(DocChunk::text).toList();
        List<List<Double>> embeddings;
        try {
            embeddings = ollamaEmbeddingClient.embed(texts);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Failed to embed chunks for: " + filename, e);
            return Response.status(502)
                    .entity(new ErrorResponse("Embedding failed: " + e.getMessage()))
                    .build();
        }

        if (embeddings == null || embeddings.size() != chunks.size()) {
            return Response.status(502)
                    .entity(new ErrorResponse("Embedding count mismatch: expected " + chunks.size() 
                            + ", got " + (embeddings == null ? 0 : embeddings.size())))
                    .build();
        }

        // Build ChunkRecord list
        List<ChunkRecord> chunkRecords = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) {
            DocChunk chunk = chunks.get(i);
            List<Double> embedding = embeddings.get(i);
            Map<String, Object> chunkMeta = new HashMap<>();
            chunkMeta.put("filename", filename);
            chunkMeta.put("category", kb.storedCategory());
            chunkMeta.put("chunk_index", chunk.chunkIndex());
            chunkMeta.put("pages", chunk.pages());
            chunkMeta.put("headings", chunk.headings());
            chunkRecords.add(new ChunkRecord(documentId, chunk.text(), embedding, chunkMeta));
        }

        // 8. Embed metadata text
        String metaText = meta.toTextForEmbedding();
        List<Double> metaEmbedding = embedMetadataText(metaText, filename);

        // 9. Persist
        try {
            String mimeType = determineMimeType(filePart, filename);
            db2Store.insertDocumentFile(documentId, filename, mimeType, fileBytes.length, fileBytes);
            db2Store.insertCustomDocument(documentId, filename, kb.id(), meta, metaEmbedding);
            db2Store.insertChunks(chunkRecords);
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "DB insert failed for: " + filename, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        // 10. Return IngestResponse
        return Response.status(201)
                .entity(new IngestResponse(documentId, filename, kb.storedCategory(), chunkRecords.size()))
                .build();
    }

    // =========================================================================
    // Helper Methods
    // =========================================================================

    private List<Double> embedMetadataText(String metaText, String filename) {
        if (metaText == null || metaText.isBlank()) {
            int dim = config != null ? config.getEmbeddingDimension() : 4096;
            List<Double> zeroVec = new ArrayList<>(dim);
            for (int i = 0; i < dim; i++) {
                zeroVec.add(0.0);
            }
            return zeroVec;
        }
        try {
            List<List<Double>> res = ollamaEmbeddingClient.embed(List.of(metaText));
            if (!res.isEmpty()) {
                return res.get(0);
            }
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Failed to embed metadata text for: " + filename, e);
        }
        
        int dim = config != null ? config.getEmbeddingDimension() : 4096;
        List<Double> zeroVec = new ArrayList<>(dim);
        for (int i = 0; i < dim; i++) {
            zeroVec.add(0.0);
        }
        return zeroVec;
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
}
