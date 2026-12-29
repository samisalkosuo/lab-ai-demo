package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;

/**
 * Metadata for one row of EXPLORE_DOCUMENTS. The BLOB ({@code ORIGINAL_FILE}) and CLOB
 * ({@code MARKDOWN}) columns are never part of this record; load them with the dedicated
 * {@code Db2Store} methods.
 *
 * <p>{@code needsReembedding} is not stored. It is computed on read and is {@code true} when the
 * stored embedding model or dimension differs from the current configuration, so the chunk
 * vectors must not be searched until the document is re-embedded.</p>
 */
public record ExploreDocument(
        @JsonbProperty("document_id")        String documentId,
        String owner,
        @JsonbProperty("content_hash")       String contentHash,
        String filename,
        @JsonbProperty("mime_type")          String mimeType,
        @JsonbProperty("file_size")          long fileSize,
        @JsonbProperty("page_count")         Integer pageCount,
        String language,
        @JsonbProperty("chunk_count")        int chunkCount,
        @JsonbProperty("embedding_model")    String embeddingModel,
        @JsonbProperty("embedding_dim")      Integer embeddingDim,
        @JsonbProperty("created_at")         String createdAt,
        @JsonbProperty("last_opened_at")     String lastOpenedAt,
        @JsonbProperty("needs_reembedding")  boolean needsReembedding
) {}
