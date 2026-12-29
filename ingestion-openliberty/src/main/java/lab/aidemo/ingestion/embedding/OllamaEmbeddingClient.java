package lab.aidemo.ingestion.embedding;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lab.aidemo.ingestion.config.AppConfig;
import jakarta.annotation.PostConstruct;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.logging.Logger;

/**
 * CDI bean that calls the Ollama /api/embed endpoint to produce text embeddings.
 */
@ApplicationScoped
public class OllamaEmbeddingClient {

    private static final Logger LOG = Logger.getLogger(OllamaEmbeddingClient.class.getName());

    @Inject
    AppConfig config;

    private HttpClient httpClient;
    private ObjectMapper objectMapper;

    @PostConstruct
    void init() {
        httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30))
                .version(HttpClient.Version.HTTP_1_1)
                .build();
        objectMapper = new ObjectMapper();
    }

    /**
     * Embeds a list of text strings using the configured Ollama embedding model.
     *
     * @param texts the texts to embed
     * @return a list of embedding vectors, one per input text
     * @throws Exception on HTTP error or parse failure
     */
    public List<List<Double>> embed(List<String> texts) throws Exception {
        String bodyJson = objectMapper.writeValueAsString(
                Map.of("model", config.getOllamaEmbeddingModel(),
                       "input", texts,
                       "stream", false));

        String authHeader = buildBasicAuth(config.getOllamaAuthUser(), config.getOllamaAuthPassword());

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(config.getOllamaUrl() + "/api/embed"))
                .header("Content-Type", "application/json")
                .header("Authorization", authHeader)
                .POST(HttpRequest.BodyPublishers.ofString(bodyJson, StandardCharsets.UTF_8))
                .timeout(Duration.ofSeconds(120))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));

        if (response.statusCode() != 200) {
            throw new Exception("Ollama embed returned HTTP " + response.statusCode() + ": " + response.body());
        }

        JsonNode root = objectMapper.readTree(response.body());
        JsonNode embeddingsNode = root.path("embeddings");
        if (embeddingsNode.isMissingNode() || !embeddingsNode.isArray()) {
            throw new Exception("Ollama embed response missing 'embeddings' array");
        }

        List<List<Double>> result = new ArrayList<>();
        for (JsonNode embNode : embeddingsNode) {
            List<Double> vector = new ArrayList<>();
            for (JsonNode val : embNode) {
                vector.add(val.asDouble());
            }
            result.add(vector);
        }
        return result;
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private static String buildBasicAuth(String user, String password) {
        String credentials = user + ":" + password;
        return "Basic " + Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));
    }
}
