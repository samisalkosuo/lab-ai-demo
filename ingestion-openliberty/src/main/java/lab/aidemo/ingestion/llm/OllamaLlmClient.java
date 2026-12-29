package lab.aidemo.ingestion.llm;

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
import java.util.Base64;
import java.util.Map;
import java.util.logging.Logger;

/**
 * CDI bean that calls the Ollama /api/generate endpoint to produce LLM text completions.
 */
@ApplicationScoped
public class OllamaLlmClient {

    private static final Logger LOG = Logger.getLogger(OllamaLlmClient.class.getName());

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
     * Sends a prompt to Ollama and returns the generated text response.
     *
     * @param prompt the prompt to send
     * @return the model's response text, trimmed
     * @throws Exception on HTTP error or parse failure
     */
    public String generate(String prompt) throws Exception {
        String bodyJson = objectMapper.writeValueAsString(
                Map.of("model", config.getOllamaChatModel(),
                       "prompt", prompt,
                       "stream", false));

        String authHeader = buildBasicAuth(config.getOllamaAuthUser(), config.getOllamaAuthPassword());

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(config.getOllamaUrl() + "/api/generate"))
                .header("Content-Type", "application/json")
                .header("Authorization", authHeader)
                .POST(HttpRequest.BodyPublishers.ofString(bodyJson, StandardCharsets.UTF_8))
                .timeout(Duration.ofSeconds(120))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));

        if (response.statusCode() != 200) {
            throw new Exception("Ollama generate returned HTTP " + response.statusCode() + ": " + response.body());
        }

        JsonNode root = objectMapper.readTree(response.body());
        return root.path("response").asText().trim();
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private static String buildBasicAuth(String user, String password) {
        String credentials = user + ":" + password;
        return "Basic " + Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));
    }
}
