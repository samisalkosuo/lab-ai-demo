package lab.aidemo.ingestion.resource;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.docling.DoclingChunker;
import lab.aidemo.ingestion.docling.DoclingClient;
import lab.aidemo.ingestion.docling.DoclingException;
import lab.aidemo.ingestion.docling.DoclingResult;
import lab.aidemo.ingestion.docling.TextChunker;
import lab.aidemo.ingestion.embedding.OllamaEmbeddingClient;
import lab.aidemo.ingestion.model.DocChunk;
import lab.aidemo.ingestion.model.DocumentFile;
import lab.aidemo.ingestion.model.ErrorResponse;
import lab.aidemo.ingestion.model.ExploreChunkRecord;
import lab.aidemo.ingestion.model.ExploreChunkResult;
import lab.aidemo.ingestion.model.ExploreDocument;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.json.bind.annotation.JsonbProperty;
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

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * JAX-RS resource providing endpoints for the self-contained Explore Document workspace.
 */
@Path("/explore")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
public class ExploreResource {

    private static final Logger LOG = Logger.getLogger(ExploreResource.class.getName());

    @Inject
    private Db2Store db2Store;

    @Inject
    private DoclingClient doclingClient;

    @Inject
    private DoclingChunker doclingChunker;

    @Inject
    private TextChunker textChunker;

    @Inject
    private OllamaEmbeddingClient embeddingClient;

    @Inject
    private AppConfig config;

    public record ExploreMarkdownResponse(
            String markdown
    ) {}

    public record ExploreSearchRequest(
            @JsonProperty("query") String query,
            @JsonProperty("top_k") @JsonbProperty("top_k") Integer topK,
            @JsonProperty("owner") String owner
    ) {}

    public record DeleteExploreDocumentResponse(
            boolean deleted
    ) {}

    // =========================================================================
    // POST /explore/documents
    // =========================================================================

    /**
     * Uploads, extracts, chunks, embeds, and stores an explore document.
     * If the owner already uploaded the exact same content hash, returns the existing document.
     */
    @POST
    @Path("/documents")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response uploadDocument(
            @FormParam("file") EntityPart filePart,
            @FormParam("owner") EntityPart ownerPart,
            @QueryParam("owner") String queryOwner) throws Exception {

        String owner = null;
        if (ownerPart != null) {
            owner = new String(ownerPart.getContent().readAllBytes(), StandardCharsets.UTF_8).trim();
        }
        if (owner == null || owner.isBlank()) {
            owner = queryOwner != null ? queryOwner.trim() : null;
        }

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String filename = filePart.getFileName().orElse("unknown");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        if (fileBytes.length == 0) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("File is empty"))
                    .build();
        }

        String contentHash = computeSha256(fileBytes);

        // Check if owner already has this document
        try {
            Optional<ExploreDocument> existing = db2Store.findExploreDocumentByHash(owner, contentHash);
            if (existing.isPresent()) {
                db2Store.touchExploreDocument(existing.get().documentId());
                Optional<ExploreDocument> touched = db2Store.getExploreDocument(existing.get().documentId());
                return Response.ok(touched.orElse(existing.get())).build();
            }
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to query existing explore document by hash", e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        String lowerFilename = filename.toLowerCase();
        String mimeType;
        String markdown;
        Integer pageCount = null;
        List<DocChunk> chunks;

        if (lowerFilename.endsWith(".pdf")) {
            mimeType = "application/pdf";
            DoclingResult doclingResult;
            try {
                doclingResult = doclingClient.convertWithMarkdown(fileBytes, filename);
            } catch (DoclingException e) {
                LOG.log(Level.WARNING, "Docling extraction failed for explore document: " + filename, e);
                return Response.status(422)
                        .entity(new ErrorResponse("Document extraction failed: " + e.getMessage()))
                        .build();
            }

            chunks = doclingChunker.chunk(doclingResult.jsonContent());
            markdown = doclingResult.markdown();
            if (markdown == null || markdown.isBlank()) {
                markdown = chunks.stream().map(DocChunk::text).collect(Collectors.joining("\n\n"));
            }

            int maxPage = chunks.stream()
                    .flatMap(c -> c.pages() != null ? c.pages().stream() : Stream.empty())
                    .max(Integer::compareTo)
                    .orElse(0);
            JsonNode pagesNode = doclingResult.jsonContent().path("pages");
            int count = (pagesNode.isObject() || pagesNode.isArray()) ? Math.max(pagesNode.size(), maxPage) : maxPage;
            pageCount = count > 0 ? count : null;

        } else if (lowerFilename.endsWith(".md") || lowerFilename.endsWith(".markdown")) {
            mimeType = "text/markdown";
            markdown = new String(fileBytes, StandardCharsets.UTF_8);
            chunks = textChunker.chunk(markdown);
        } else if (lowerFilename.endsWith(".txt")) {
            mimeType = "text/plain";
            markdown = new String(fileBytes, StandardCharsets.UTF_8);
            chunks = textChunker.chunk(markdown);
        } else {
            return Response.status(415)
                    .entity(new ErrorResponse("Unsupported file type: only PDF, Markdown (.md), and text (.txt) files are supported"))
                    .build();
        }

        if (chunks.isEmpty()) {
            return Response.status(422)
                    .entity(new ErrorResponse("No text could be extracted from the document"))
                    .build();
        }

        // Embed chunks
        List<String> textsToEmbed = chunks.stream().map(DocChunk::text).toList();
        List<List<Double>> embeddings;
        try {
            embeddings = embeddingClient.embed(textsToEmbed);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Embedding request failed: " + e.getMessage(), e);
            return Response.status(502)
                    .entity(new ErrorResponse("Embedding service error: " + e.getMessage()))
                    .build();
        }

        List<ExploreChunkRecord> chunkRecords = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) {
            DocChunk c = chunks.get(i);
            List<Double> emb = (i < embeddings.size()) ? embeddings.get(i) : Collections.emptyList();
            chunkRecords.add(new ExploreChunkRecord(c.chunkIndex(), c.text(), c.headings(), c.pages(), emb));
        }

        String docId;
        try {
            docId = db2Store.insertExploreDocument(
                    owner, contentHash, filename, mimeType, fileBytes.length, pageCount,
                    fileBytes, markdown, null, config.getOllamaEmbeddingModel(), chunkRecords);
        } catch (SQLException e) {
            if ("23505".equals(e.getSQLState())) {
                Optional<ExploreDocument> raceExisting = db2Store.findExploreDocumentByHash(owner, contentHash);
                if (raceExisting.isPresent()) {
                    return Response.ok(raceExisting.get()).build();
                }
            }
            LOG.log(Level.SEVERE, "Failed to insert explore document: " + filename, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        try {
            Optional<ExploreDocument> created = db2Store.getExploreDocument(docId);
            return Response.status(Response.Status.CREATED)
                    .entity(created.orElseThrow())
                    .build();
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "Failed to retrieve newly created explore document: " + docId, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/documents?owner=
    // =========================================================================

    /**
     * Lists recent explore documents for the specified owner.
     */
    @GET
    @Path("/documents")
    public Response listDocuments(
            @QueryParam("owner") String owner,
            @QueryParam("limit") @DefaultValue("20") int limit) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        int clampedLimit = Math.min(Math.max(limit, 1), 100);

        try {
            List<ExploreDocument> docs = db2Store.listExploreDocuments(owner.trim(), clampedLimit);
            return Response.ok(docs).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list explore documents for owner: " + owner, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/documents/{id}?owner=
    // =========================================================================

    /**
     * Retrieves metadata for an explore document, validating owner access.
     */
    @GET
    @Path("/documents/{id}")
    public Response getDocument(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<ExploreDocument> docOpt = db2Store.getExploreDocument(id);
            if (docOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Explore document not found: " + id))
                        .build();
            }

            ExploreDocument doc = docOpt.get();
            if (!owner.trim().equals(doc.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this document"))
                        .build();
            }

            db2Store.touchExploreDocument(id);
            Optional<ExploreDocument> touched = db2Store.getExploreDocument(id);
            return Response.ok(touched.orElse(doc)).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to get explore document: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/documents/{id}/file?owner=
    // =========================================================================

    /**
     * Downloads the original source file of an explore document.
     */
    @GET
    @Path("/documents/{id}/file")
    @Produces(MediaType.WILDCARD)
    public Response getOriginalFile(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .type(MediaType.APPLICATION_JSON)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<ExploreDocument> docOpt = db2Store.getExploreDocument(id);
            if (docOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .type(MediaType.APPLICATION_JSON)
                        .entity(new ErrorResponse("Explore document not found: " + id))
                        .build();
            }

            ExploreDocument doc = docOpt.get();
            if (!owner.trim().equals(doc.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .type(MediaType.APPLICATION_JSON)
                        .entity(new ErrorResponse("Access denied: you do not own this document"))
                        .build();
            }

            Optional<DocumentFile> fileOpt = db2Store.getExploreOriginalFile(id);
            if (fileOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .type(MediaType.APPLICATION_JSON)
                        .entity(new ErrorResponse("Original file not found for document: " + id))
                        .build();
            }

            DocumentFile docFile = fileOpt.get();
            String mimeType = docFile.mimeType() != null && !docFile.mimeType().isBlank()
                    ? docFile.mimeType()
                    : MediaType.APPLICATION_OCTET_STREAM;

            return Response.ok(docFile.content(), mimeType)
                    .header("Content-Disposition", ContentDispositions.of("inline", docFile.filename()))
                    .header("Content-Length", docFile.fileSize())
                    .build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to retrieve explore document file: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .type(MediaType.APPLICATION_JSON)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/documents/{id}/markdown?owner=
    // =========================================================================

    /**
     * Retrieves the stored Markdown text of an explore document.
     */
    @GET
    @Path("/documents/{id}/markdown")
    public Response getMarkdown(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<ExploreDocument> docOpt = db2Store.getExploreDocument(id);
            if (docOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Explore document not found: " + id))
                        .build();
            }

            ExploreDocument doc = docOpt.get();
            if (!owner.trim().equals(doc.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this document"))
                        .build();
            }

            Optional<String> mdOpt = db2Store.getExploreMarkdown(id);
            if (mdOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Markdown not found for document: " + id))
                        .build();
            }

            return Response.ok(new ExploreMarkdownResponse(mdOpt.get())).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to retrieve explore document markdown: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // POST /explore/documents/{id}/search
    // =========================================================================

    /**
     * Runs a vector similarity search restricted to the chunks of one explore document.
     */
    @POST
    @Path("/documents/{id}/search")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response searchChunks(
            @PathParam("id") String id,
            @QueryParam("owner") String queryOwner,
            ExploreSearchRequest req) {

        String owner = (req != null && req.owner() != null && !req.owner().isBlank())
                ? req.owner().trim()
                : (queryOwner != null ? queryOwner.trim() : null);

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        if (req == null || req.query() == null || req.query().isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'query' is required"))
                    .build();
        }

        try {
            Optional<ExploreDocument> docOpt = db2Store.getExploreDocument(id);
            if (docOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Explore document not found: " + id))
                        .build();
            }

            ExploreDocument doc = docOpt.get();
            if (!owner.equals(doc.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this document"))
                        .build();
            }

            // If model or dimension changed, try re-embedding from stored markdown
            if (doc.needsReembedding()) {
                Optional<String> mdOpt = db2Store.getExploreMarkdown(id);
                if (mdOpt.isPresent() && !mdOpt.get().isBlank()) {
                    List<DocChunk> chunks = textChunker.chunk(mdOpt.get());
                    if (!chunks.isEmpty()) {
                        List<String> textsToEmbed = chunks.stream().map(DocChunk::text).toList();
                        try {
                            List<List<Double>> embs = embeddingClient.embed(textsToEmbed);
                            List<ExploreChunkRecord> newChunks = new ArrayList<>();
                            for (int i = 0; i < chunks.size(); i++) {
                                DocChunk c = chunks.get(i);
                                newChunks.add(new ExploreChunkRecord(c.chunkIndex(), c.text(), c.headings(), c.pages(), embs.get(i)));
                            }
                            db2Store.replaceExploreChunks(id, config.getOllamaEmbeddingModel(), newChunks);
                        } catch (Exception e) {
                            LOG.log(Level.WARNING, "Auto re-embedding failed for document: " + id, e);
                            return Response.status(502)
                                    .entity(new ErrorResponse("Re-embedding failed: " + e.getMessage()))
                                    .build();
                        }
                    }
                }
            }

            List<List<Double>> queryEmbeddings;
            try {
                queryEmbeddings = embeddingClient.embed(List.of(req.query()));
            } catch (Exception e) {
                LOG.log(Level.WARNING, "Embedding search query failed", e);
                return Response.status(502)
                        .entity(new ErrorResponse("Embedding service error: " + e.getMessage()))
                        .build();
            }

            int topK = req.topK() != null ? Math.min(Math.max(req.topK(), 1), 100) : 5;
            List<ExploreChunkResult> results = db2Store.searchExploreChunks(id, queryEmbeddings.get(0), topK);
            return Response.ok(results).build();

        } catch (IllegalStateException e) {
            LOG.log(Level.WARNING, "Document search failed because re-embedding is required: " + id, e);
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse(e.getMessage()))
                    .build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to search explore document chunks: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // DELETE /explore/documents/{id}?owner=
    // =========================================================================

    /**
     * Deletes an explore document and its chunks.
     */
    @DELETE
    @Path("/documents/{id}")
    public Response deleteDocument(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<ExploreDocument> docOpt = db2Store.getExploreDocument(id);
            if (docOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Explore document not found: " + id))
                        .build();
            }

            ExploreDocument doc = docOpt.get();
            if (!owner.trim().equals(doc.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this document"))
                        .build();
            }

            boolean deleted = db2Store.deleteExploreDocument(id);
            return Response.ok(new DeleteExploreDocumentResponse(deleted)).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to delete explore document: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    private static String computeSha256(byte[] data) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashBytes = digest.digest(data);
            StringBuilder sb = new StringBuilder();
            for (byte b : hashBytes) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 algorithm not available", e);
        }
    }
}
