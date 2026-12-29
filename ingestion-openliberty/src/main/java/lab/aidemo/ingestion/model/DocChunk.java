package lab.aidemo.ingestion.model;

import java.util.List;

public record DocChunk(
        String text,
        int chunkIndex,
        List<String> headings,
        List<Integer> pages
) {}
