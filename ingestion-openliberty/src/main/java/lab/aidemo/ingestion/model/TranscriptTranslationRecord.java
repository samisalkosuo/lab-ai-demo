package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;

/**
 * Persisted translation for a transcript in a specific format and target language.
 */
public record TranscriptTranslationRecord(
        @JsonbProperty("translation_id")    String translationId,
        @JsonbProperty("transcript_id")     String transcriptId,
        String owner,
        @JsonbProperty("target_language")   String targetLanguage,
        String format,
        String content,
        @JsonbProperty("created_at")        String createdAt,
        @JsonbProperty("updated_at")        String updatedAt
) {}
