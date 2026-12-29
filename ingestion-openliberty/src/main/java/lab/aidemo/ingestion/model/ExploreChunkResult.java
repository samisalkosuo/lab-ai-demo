package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import java.util.List;

/**
 * A chunk returned from a vector search restricted to one explore document.
 * {@code score} is the cosine distance (lower is closer).
 */
public record ExploreChunkResult(
        @JsonbProperty("chunk_id")     String chunkId,
        @JsonbProperty("document_id")  String documentId,
        @JsonbProperty("chunk_index")  int chunkIndex,
        String content,
        List<String> headings,
        List<Integer> pages,
        double score
) {}
