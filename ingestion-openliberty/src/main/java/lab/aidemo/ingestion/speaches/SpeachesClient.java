package lab.aidemo.ingestion.speaches;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lab.aidemo.ingestion.config.AppConfig;
import jakarta.annotation.PostConstruct;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;
import java.util.UUID;
import java.util.logging.Logger;

/**
 * CDI bean that calls the Speaches Whisper API (/v1/audio/transcriptions) to transcribe audio/video.
 */
@ApplicationScoped
public class SpeachesClient {

    private static final Logger LOG = Logger.getLogger(SpeachesClient.class.getName());

    @Inject
    private AppConfig config;

    private HttpClient httpClient;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @PostConstruct
    void init() {
        httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30))
                .version(HttpClient.Version.HTTP_1_1)
                .build();
    }

    /**
     * Transcribes an audio/video file using the Speaches API.
     *
     * @param fileBytes the raw audio/video bytes
     * @param filename  original filename
     * @param language  optional language hint (e.g. "fi", "en", "sv", or null for auto-detect)
     * @return {@link SpeachesResult} containing text, srt, vtt, raw JSON, and metadata
     * @throws SpeachesException on HTTP error or transcription failure
     */
    /**
     * Resolves the model to use: uses configured default model if present, or queries
     * GET /v1/models from Speaches to pick the first installed model, falling back to "whisper-1".
     */
    public String resolveModel() {
        String configured = config.getSpeachesDefaultModel();
        if (configured != null && !configured.isBlank()) {
            return configured.trim();
        }

        try {
            String baseUrl = getBaseUrl();
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + "/v1/models"))
                    .GET()
                    .timeout(Duration.ofSeconds(10))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() == 200) {
                JsonNode root = objectMapper.readTree(response.body());
                JsonNode data = root.path("data");
                if (data.isArray() && !data.isEmpty()) {
                    for (JsonNode item : data) {
                        String id = item.path("id").asText("").trim();
                        if (!id.isEmpty()) {
                            LOG.info("Auto-discovered installed Speaches model: " + id);
                            return id;
                        }
                    }
                }
            }
        } catch (Exception e) {
            LOG.warning("Could not auto-discover models from Speaches /v1/models: " + e.getMessage());
        }

        return "whisper-1";
    }

    private String getBaseUrl() {
        String url = config.getSpeachesUrl();
        if (url == null || url.isBlank()) {
            url = "http://localhost:8000";
        }
        if (url.endsWith("/")) {
            url = url.substring(0, url.length() - 1);
        }
        return url;
    }

    public SpeachesResult transcribe(byte[] fileBytes, String filename, String language) throws SpeachesException {
        String modelName = resolveModel();
        LOG.info("Sending audio/video file '" + filename + "' (" + fileBytes.length + " bytes) to Speaches using model '" + modelName + "'...");
        String boundary = "Boundary" + UUID.randomUUID().toString().replace("-", "");
        byte[] body = buildMultipartBody(fileBytes, filename, language, modelName, boundary);

        String endpoint = getBaseUrl() + "/v1/audio/transcriptions";

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .timeout(Duration.ofMinutes(10)) // Audio/video transcription on CPU can take time
                .build();

        HttpResponse<String> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException | InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SpeachesException("Failed to contact Speaches server: " + e.getMessage(), e);
        }

        if (response.statusCode() != 200) {
            throw new SpeachesException("Speaches returned HTTP " + response.statusCode() + ": " + response.body());
        }

        String rawJson = response.body();
        JsonNode root;
        try {
            root = objectMapper.readTree(rawJson);
        } catch (IOException e) {
            throw new SpeachesException("Failed to parse Speaches JSON response: " + e.getMessage(), e);
        }

        String text = root.path("text").asText("").trim();
        String detectedLang = root.path("language").asText(language != null ? language : "");
        Double duration = root.has("duration") && !root.path("duration").isNull() ? root.path("duration").asDouble() : null;
        String model = root.path("model").asText("whisper");

        JsonNode segmentsNode = root.path("segments");
        String srt = buildSrt(segmentsNode, text);
        String vtt = buildVtt(segmentsNode, text);

        LOG.info("Speaches transcription completed for '" + filename + "', detected language: " + detectedLang);
        return new SpeachesResult(text, srt, vtt, rawJson, detectedLang, duration, model);
    }

    private byte[] buildMultipartBody(byte[] fileBytes, String filename, String language, String modelName, String boundary) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            // Part 1: file
            String filePartHeader = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"file\"; filename=\"" + filename + "\"\r\n"
                    + "Content-Type: application/octet-stream\r\n"
                    + "\r\n";
            out.write(filePartHeader.getBytes(StandardCharsets.UTF_8));
            out.write(fileBytes);
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));

            // Part 2: model
            String modelPart = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"model\"\r\n"
                    + "\r\n"
                    + modelName + "\r\n";
            out.write(modelPart.getBytes(StandardCharsets.UTF_8));

            // Part 3: response_format=verbose_json
            String formatPart = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"response_format\"\r\n"
                    + "\r\n"
                    + "verbose_json\r\n";
            out.write(formatPart.getBytes(StandardCharsets.UTF_8));

            // Part 4: language (if provided)
            if (language != null && !language.isBlank() && !"auto".equalsIgnoreCase(language)) {
                String langPart = "--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"language\"\r\n"
                        + "\r\n"
                        + language.trim().toLowerCase(Locale.ROOT) + "\r\n";
                out.write(langPart.getBytes(StandardCharsets.UTF_8));
            }

            // Final boundary
            out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("Unexpected IOException building multipart body", e);
        }
    }

    private String buildSrt(JsonNode segmentsNode, String fallbackText) {
        if (segmentsNode == null || !segmentsNode.isArray() || segmentsNode.isEmpty()) {
            return fallbackText.isBlank() ? "" : "1\n00:00:00,000 --> 00:00:10,000\n" + fallbackText + "\n\n";
        }
        StringBuilder sb = new StringBuilder();
        int index = 1;
        for (JsonNode seg : segmentsNode) {
            double start = seg.path("start").asDouble(0.0);
            double end = seg.path("end").asDouble(start + 2.0);
            String segText = seg.path("text").asText("").trim();
            if (segText.isBlank()) continue;

            sb.append(index++).append("\n");
            sb.append(formatSrtTime(start)).append(" --> ").append(formatSrtTime(end)).append("\n");
            sb.append(segText).append("\n\n");
        }
        return sb.toString().trim();
    }

    private String buildVtt(JsonNode segmentsNode, String fallbackText) {
        StringBuilder sb = new StringBuilder("WEBVTT\n\n");
        if (segmentsNode == null || !segmentsNode.isArray() || segmentsNode.isEmpty()) {
            if (!fallbackText.isBlank()) {
                sb.append("1\n00:00:00.000 --> 00:00:10.000\n").append(fallbackText).append("\n\n");
            }
            return sb.toString().trim();
        }
        int index = 1;
        for (JsonNode seg : segmentsNode) {
            double start = seg.path("start").asDouble(0.0);
            double end = seg.path("end").asDouble(start + 2.0);
            String segText = seg.path("text").asText("").trim();
            if (segText.isBlank()) continue;

            sb.append(index++).append("\n");
            sb.append(formatVttTime(start)).append(" --> ").append(formatVttTime(end)).append("\n");
            sb.append(segText).append("\n\n");
        }
        return sb.toString().trim();
    }

    private String formatSrtTime(double totalSeconds) {
        long millisTotal = (long) (totalSeconds * 1000);
        long hours = millisTotal / 3600000;
        long minutes = (millisTotal % 3600000) / 60000;
        long seconds = (millisTotal % 60000) / 1000;
        long millis = millisTotal % 1000;
        return String.format(Locale.ROOT, "%02d:%02d:%02d,%03d", hours, minutes, seconds, millis);
    }

    private String formatVttTime(double totalSeconds) {
        long millisTotal = (long) (totalSeconds * 1000);
        long hours = millisTotal / 3600000;
        long minutes = (millisTotal % 3600000) / 60000;
        long seconds = (millisTotal % 60000) / 1000;
        long millis = millisTotal % 1000;
        return String.format(Locale.ROOT, "%02d:%02d:%02d.%03d", hours, minutes, seconds, millis);
    }
}
