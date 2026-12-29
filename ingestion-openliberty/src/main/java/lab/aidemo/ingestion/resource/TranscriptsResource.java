package lab.aidemo.ingestion.resource;

import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.model.DocumentFile;
import lab.aidemo.ingestion.model.ErrorResponse;
import lab.aidemo.ingestion.model.TranscriptRecord;
import lab.aidemo.ingestion.model.TranscriptTranslationRecord;
import jakarta.json.bind.annotation.JsonbProperty;
import lab.aidemo.ingestion.speaches.SpeachesClient;
import lab.aidemo.ingestion.speaches.SpeachesException;
import lab.aidemo.ingestion.speaches.SpeachesResult;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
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
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * JAX-RS resource providing endpoints for audio/video transcription and transcript persistence.
 */
@Path("/explore")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
public class TranscriptsResource {

    private static final Logger LOG = Logger.getLogger(TranscriptsResource.class.getName());

    @Inject
    private Db2Store db2Store;

    @Inject
    private SpeachesClient speachesClient;

    @Inject
    private AppConfig config;

    public record DeleteTranscriptResponse(
            boolean deleted
    ) {}

    public record SaveTranslationRequest(
            @JsonbProperty("target_language") String targetLanguage,
            String format,
            String content
    ) {}

    // =========================================================================
    // POST /explore/transcripts
    // =========================================================================

    /**
     * Uploads audio/video, transcribes via Speaches, and persists to Db2.
     * If the owner already uploaded the exact same content hash, returns the existing transcript.
     */
    @POST
    @Path("/transcripts")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    public Response uploadAndTranscribe(
            @FormParam("file") EntityPart filePart,
            @FormParam("owner") EntityPart ownerPart,
            @FormParam("language") EntityPart languagePart,
            @QueryParam("owner") String queryOwner,
            @QueryParam("language") String queryLanguage) throws Exception {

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

        String language = null;
        if (languagePart != null) {
            language = new String(languagePart.getContent().readAllBytes(), StandardCharsets.UTF_8).trim();
        }
        if (language == null || language.isBlank()) {
            language = queryLanguage != null ? queryLanguage.trim() : null;
        }

        if (filePart == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("Missing 'file' form part"))
                    .build();
        }

        String filename = filePart.getFileName().orElse("audio");
        byte[] fileBytes = filePart.getContent().readAllBytes();
        if (fileBytes.length == 0) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("File is empty"))
                    .build();
        }

        String contentHash = computeSha256(fileBytes);

        // Check if owner already has this transcript
        try {
            Optional<TranscriptRecord> existing = db2Store.findTranscriptByHash(owner, contentHash);
            if (existing.isPresent()) {
                db2Store.touchTranscript(existing.get().transcriptId());
                Optional<TranscriptRecord> touched = db2Store.getTranscript(existing.get().transcriptId());
                return Response.ok(touched.orElse(existing.get())).build();
            }
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to query existing transcript by hash", e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }

        // Transcribe via Speaches
        SpeachesResult speachesResult;
        try {
            speachesResult = speachesClient.transcribe(fileBytes, filename, language);
        } catch (SpeachesException e) {
            LOG.log(Level.WARNING, "Transcription failed for file: " + filename, e);
            return Response.status(422)
                    .entity(new ErrorResponse("Speech transcription failed: " + e.getMessage()))
                    .build();
        }

        String mimeType = detectMimeType(filename, filePart.getHeaders().getFirst("Content-Type"));
        byte[] mediaToStore = config.isStoreMediaFiles() ? fileBytes : null;

        try {
            String transcriptId = db2Store.insertTranscript(
                    owner,
                    contentHash,
                    filename,
                    mimeType,
                    fileBytes.length,
                    speachesResult.duration(),
                    speachesResult.language(),
                    mediaToStore,
                    speachesResult.text(),
                    speachesResult.srt(),
                    speachesResult.vtt(),
                    speachesResult.rawJson(),
                    speachesResult.model()
            );

            Optional<TranscriptRecord> saved = db2Store.getTranscript(transcriptId);
            return Response.status(Response.Status.CREATED)
                    .entity(saved.orElseThrow())
                    .build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to insert transcript into Db2: " + filename, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/transcripts?owner=
    // =========================================================================

    /**
     * Lists recent transcripts for the specified owner.
     */
    @GET
    @Path("/transcripts")
    public Response listTranscripts(
            @QueryParam("owner") String owner,
            @QueryParam("limit") @DefaultValue("20") int limit) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        int clampedLimit = Math.min(Math.max(limit, 1), 100);

        try {
            List<TranscriptRecord> list = db2Store.listTranscripts(owner.trim(), clampedLimit);
            return Response.ok(list).build();
        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list transcripts for owner: " + owner, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/transcripts/{id}?owner=
    // =========================================================================

    /**
     * Retrieves full transcript record, validating owner access.
     */
    @GET
    @Path("/transcripts/{id}")
    public Response getTranscript(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<TranscriptRecord> transcriptOpt = db2Store.getTranscript(id);
            if (transcriptOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Transcript not found: " + id))
                        .build();
            }

            TranscriptRecord transcript = transcriptOpt.get();
            if (!owner.trim().equals(transcript.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this transcript"))
                        .build();
            }

            db2Store.touchTranscript(id);
            return Response.ok(transcript).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to get transcript: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/transcripts/{id}/file?owner=
    // =========================================================================

    /**
     * Retrieves the stored raw media file of a transcript (if media storage was enabled).
     */
    @GET
    @Path("/transcripts/{id}/file")
    public Response getMediaFile(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<TranscriptRecord> transcriptOpt = db2Store.getTranscript(id);
            if (transcriptOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Transcript not found: " + id))
                        .build();
            }

            TranscriptRecord transcript = transcriptOpt.get();
            if (!owner.trim().equals(transcript.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this transcript"))
                        .build();
            }

            Optional<DocumentFile> fileOpt = db2Store.getTranscriptMediaFile(id);
            if (fileOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .type(MediaType.APPLICATION_JSON)
                        .entity(new ErrorResponse("Original media file is not stored for transcript: " + id))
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
            LOG.log(Level.SEVERE, "Failed to retrieve transcript media file: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .type(MediaType.APPLICATION_JSON)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // DELETE /explore/transcripts/{id}?owner=
    // =========================================================================

    /**
     * Deletes a transcript owned by the user.
     */
    @DELETE
    @Path("/transcripts/{id}")
    public Response deleteTranscript(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<TranscriptRecord> transcriptOpt = db2Store.getTranscript(id);
            if (transcriptOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Transcript not found: " + id))
                        .build();
            }

            TranscriptRecord transcript = transcriptOpt.get();
            if (!owner.trim().equals(transcript.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this transcript"))
                        .build();
            }

            boolean deleted = db2Store.deleteTranscript(id);
            return Response.ok(new DeleteTranscriptResponse(deleted)).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to delete transcript: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // GET /explore/transcripts/{id}/translations?owner=
    // =========================================================================

    /**
     * Lists persisted translations for a transcript.
     */
    @GET
    @Path("/transcripts/{id}/translations")
    public Response listTranslations(
            @PathParam("id") String id,
            @QueryParam("owner") String owner) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        try {
            Optional<TranscriptRecord> transcriptOpt = db2Store.getTranscript(id);
            if (transcriptOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Transcript not found: " + id))
                        .build();
            }

            TranscriptRecord transcript = transcriptOpt.get();
            if (!owner.trim().equals(transcript.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this transcript"))
                        .build();
            }

            List<TranscriptTranslationRecord> list = db2Store.listTranscriptTranslations(id, owner.trim());
            return Response.ok(list).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to list transcript translations: " + id, e);
            return Response.status(Response.Status.INTERNAL_SERVER_ERROR)
                    .entity(new ErrorResponse("Database error: " + e.getMessage()))
                    .build();
        }
    }

    // =========================================================================
    // POST /explore/transcripts/{id}/translations?owner=
    // =========================================================================

    /**
     * Persists or updates a translation for a transcript.
     */
    @POST
    @Path("/transcripts/{id}/translations")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response saveTranslation(
            @PathParam("id") String id,
            @QueryParam("owner") String owner,
            SaveTranslationRequest req) {

        if (owner == null || owner.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'owner' is required"))
                    .build();
        }

        if (req == null || req.targetLanguage() == null || req.targetLanguage().isBlank()
                || req.format() == null || req.format().isBlank()
                || req.content() == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(new ErrorResponse("'target_language', 'format', and 'content' are required"))
                    .build();
        }

        try {
            Optional<TranscriptRecord> transcriptOpt = db2Store.getTranscript(id);
            if (transcriptOpt.isEmpty()) {
                return Response.status(Response.Status.NOT_FOUND)
                        .entity(new ErrorResponse("Transcript not found: " + id))
                        .build();
            }

            TranscriptRecord transcript = transcriptOpt.get();
            if (!owner.trim().equals(transcript.owner())) {
                return Response.status(Response.Status.FORBIDDEN)
                        .entity(new ErrorResponse("Access denied: you do not own this transcript"))
                        .build();
            }

            db2Store.saveTranscriptTranslation(
                    id,
                    owner.trim(),
                    req.targetLanguage().trim(),
                    req.format().trim(),
                    req.content()
            );

            Optional<TranscriptTranslationRecord> saved = db2Store.getTranscriptTranslation(
                    id,
                    owner.trim(),
                    req.targetLanguage().trim(),
                    req.format().trim()
            );

            return Response.ok(saved.orElseThrow()).build();

        } catch (SQLException e) {
            LOG.log(Level.SEVERE, "Failed to save transcript translation: " + id, e);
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
            byte[] hash = digest.digest(data);
            StringBuilder hexString = new StringBuilder();
            for (byte b : hash) {
                String hex = Integer.toHexString(0xff & b);
                if (hex.length() == 1) hexString.append('0');
                hexString.append(hex);
            }
            return hexString.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new RuntimeException("SHA-256 algorithm not available", e);
        }
    }

    private static String detectMimeType(String filename, String headerContentType) {
        if (headerContentType != null && !headerContentType.isBlank() && !headerContentType.contains("octet-stream")) {
            return headerContentType;
        }
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        return "application/octet-stream";
    }
}
