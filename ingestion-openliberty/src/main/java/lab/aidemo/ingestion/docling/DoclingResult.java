package lab.aidemo.ingestion.docling;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Result of a Docling conversion containing both structured JSON AST and Markdown text.
 */
public record DoclingResult(
        JsonNode jsonContent,
        String markdown
) {}
