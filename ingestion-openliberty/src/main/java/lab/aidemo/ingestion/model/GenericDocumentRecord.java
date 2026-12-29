package lab.aidemo.ingestion.model;

import java.util.Map;

public record GenericDocumentRecord(
        String documentId,
        String documentName,
        String category,
        Map<String, Object> metadata
) {}
