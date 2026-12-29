package lab.aidemo.ingestion.docling;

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
import java.util.UUID;

/**
 * CDI bean that calls docling-serve to convert a document to JSON.
 * Uses JDK {@link HttpClient} with a manually constructed multipart/form-data body.
 */
@ApplicationScoped
public class DoclingClient {

    @Inject
    AppConfig config;

    private HttpClient httpClient;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @PostConstruct
    void init() {
        // Force HTTP/1.1 — docling-serve (uvicorn) may reject HTTP/2 upgrade
        // requests, which JDK HttpClient attempts by default.
        httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30))
                .version(java.net.http.HttpClient.Version.HTTP_1_1)
                .build();
    }

    /**
     * Converts a document to a Docling JSON structure.
     *
     * @param fileBytes the raw bytes of the file to convert
     * @param filename  the original filename (used in the multipart Content-Disposition)
     * @return the {@code json_content} {@link JsonNode} from the docling-serve response
     * @throws DoclingException on HTTP error or missing json_content
     */
    public JsonNode convert(byte[] fileBytes, String filename) throws DoclingException {
        // Use a simple alphanumeric boundary — some servers reject boundaries with
        // special characters or leading hyphens in the Content-Type header value.
        String boundary = "Boundary" + UUID.randomUUID().toString().replace("-", "");
        byte[] body = buildMultipartBody(fileBytes, filename, boundary);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(config.getDoclingUrl() + "/v1/convert/file"))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .timeout(Duration.ofSeconds(300))
                .build();

        HttpResponse<String> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException | InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new DoclingException("Failed to contact docling-serve: " + e.getMessage(), e);
        }

        if (response.statusCode() != 200) {
            throw new DoclingException(
                    "Docling returned HTTP " + response.statusCode() + ": " + response.body());
        }

        JsonNode root;
        try {
            root = objectMapper.readTree(response.body());
        } catch (IOException e) {
            throw new DoclingException("Failed to parse docling-serve response JSON: " + e.getMessage(), e);
        }

        JsonNode jsonContent = root.path("document").path("json_content");
        if (jsonContent.isMissingNode() || jsonContent.isNull()) {
            throw new DoclingException("No json_content in docling response");
        }
        return jsonContent;
    }

    /**
     * Converts a document to a Docling JSON structure and Markdown in a single call.
     *
     * @param fileBytes the raw bytes of the file to convert
     * @param filename  the original filename (used in the multipart Content-Disposition)
     * @return a {@link DoclingResult} containing both {@code json_content} and {@code md_content}
     * @throws DoclingException on HTTP error or missing json_content
     */
    public DoclingResult convertWithMarkdown(byte[] fileBytes, String filename) throws DoclingException {
        String boundary = "Boundary" + UUID.randomUUID().toString().replace("-", "");
        byte[] body = buildMultipartBodyWithMarkdown(fileBytes, filename, boundary);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(config.getDoclingUrl() + "/v1/convert/file"))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .timeout(Duration.ofSeconds(300))
                .build();

        HttpResponse<String> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException | InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new DoclingException("Failed to contact docling-serve: " + e.getMessage(), e);
        }

        if (response.statusCode() != 200) {
            throw new DoclingException(
                    "Docling returned HTTP " + response.statusCode() + ": " + response.body());
        }

        JsonNode root;
        try {
            root = objectMapper.readTree(response.body());
        } catch (IOException e) {
            throw new DoclingException("Failed to parse docling-serve response JSON: " + e.getMessage(), e);
        }

        JsonNode docNode = root.path("document");
        JsonNode jsonContent = docNode.path("json_content");
        if (jsonContent.isMissingNode() || jsonContent.isNull()) {
            throw new DoclingException("No json_content in docling response");
        }

        String mdContent = docNode.path("md_content").asText("");

        return new DoclingResult(jsonContent, mdContent);
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private byte[] buildMultipartBody(byte[] fileBytes, String filename, String boundary) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            // Part 1: file
            String filePartHeader = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"files\"; filename=\"" + filename + "\"\r\n"
                    + "Content-Type: application/octet-stream\r\n"
                    + "\r\n";
            out.write(filePartHeader.getBytes(StandardCharsets.UTF_8));
            out.write(fileBytes);
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));

            // Part 2: to_formats=json
            String formatsPart = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"to_formats\"\r\n"
                    + "\r\n"
                    + "json\r\n";
            out.write(formatsPart.getBytes(StandardCharsets.UTF_8));

            // Final boundary
            out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

            return out.toByteArray();
        } catch (IOException e) {
            // ByteArrayOutputStream never throws on write
            throw new IllegalStateException("Unexpected IOException building multipart body", e);
        }
    }

    private byte[] buildMultipartBodyWithMarkdown(byte[] fileBytes, String filename, String boundary) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            // Part 1: file
            String filePartHeader = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"files\"; filename=\"" + filename + "\"\r\n"
                    + "Content-Type: application/octet-stream\r\n"
                    + "\r\n";
            out.write(filePartHeader.getBytes(StandardCharsets.UTF_8));
            out.write(fileBytes);
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));

            // Part 2: to_formats=json
            String formatsPartJson = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"to_formats\"\r\n"
                    + "\r\n"
                    + "json\r\n";
            out.write(formatsPartJson.getBytes(StandardCharsets.UTF_8));

            // Part 3: to_formats=md
            String formatsPartMd = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"to_formats\"\r\n"
                    + "\r\n"
                    + "md\r\n";
            out.write(formatsPartMd.getBytes(StandardCharsets.UTF_8));

            // Final boundary
            out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

            return out.toByteArray();
        } catch (IOException e) {
            // ByteArrayOutputStream never throws on write
            throw new IllegalStateException("Unexpected IOException building multipart body", e);
        }
    }
}
