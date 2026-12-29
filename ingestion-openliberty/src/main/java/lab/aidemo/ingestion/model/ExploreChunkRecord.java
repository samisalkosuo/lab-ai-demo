package lab.aidemo.ingestion.model;

import java.util.List;

/**
 * A chunk with its embedding, ready to be inserted into EXPLORE_CHUNKS.
 * {@code headings} and {@code pages} may be null or empty.
 */
public record ExploreChunkRecord(
        int chunkIndex,
        String content,
        List<String> headings,
        List<Integer> pages,
        List<Double> embedding
) {}
