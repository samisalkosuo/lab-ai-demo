package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;

/**
 * Metadata and transcript content for one row of EXPLORE_TRANSCRIPTS.
 */
public record TranscriptRecord(
        @JsonbProperty("transcript_id")     String transcriptId,
        String owner,
        @JsonbProperty("content_hash")      String contentHash,
        String filename,
        @JsonbProperty("mime_type")         String mimeType,
        @JsonbProperty("file_size")         long fileSize,
        @JsonbProperty("duration_seconds")  Double durationSeconds,
        String language,
        @JsonbProperty("has_media_file")    boolean hasMediaFile,
        String text,
        String srt,
        String vtt,
        @JsonbProperty("raw_json")          String rawJson,
        String model,
        @JsonbProperty("created_at")        String createdAt,
        @JsonbProperty("last_opened_at")    String lastOpenedAt
) {}
