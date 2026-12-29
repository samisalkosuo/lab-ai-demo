package lab.aidemo.ingestion.resource;

import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.model.HealthResponse;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * JAX-RS resource providing the {@code GET /health} endpoint.
 * <p>
 * Probes three backends:
 * <ul>
 *   <li>Db2 — via {@link Db2Store#ping()}</li>
 *   <li>Ollama embedding provider — GET {@code {OLLAMA_URL}/}</li>
 *   <li>Ollama LLM provider — same probe (same server)</li>
 * </ul>
 */
@Path("/health")
@RequestScoped
public class HealthResource {

    private static final Logger LOG = Logger.getLogger(HealthResource.class.getName());

    @Inject
    private Db2Store db2Store;

    @Inject
    private AppConfig config;

    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public HealthResponse health() {
        boolean dbOk = db2Store != null && db2Store.ping();
        String dbStatus = dbOk ? "ok" : "error: unable to connect to Db2";

        String ollamaStatus = probeOllama();

        String overallStatus = (dbOk && "ok".equals(ollamaStatus)) ? "ok" : "degraded";

        return new HealthResponse(
                overallStatus,
                dbStatus,
                ollamaStatus,   // embedding_provider
                ollamaStatus    // llm_provider (same server)
        );
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Does a lightweight GET to {@code {OLLAMA_URL}/} with a 5-second timeout.
     * Any HTTP response (even a non-200) is treated as "ok" since it means the
     * server is reachable. A connection error returns an error string.
     */
    private String probeOllama() {
        if (config == null) {
            return "error: config unavailable";
        }
        try {
            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(5))
                    .build();
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(config.getOllamaUrl() + "/"))
                    .GET()
                    .timeout(Duration.ofSeconds(5))
                    .build();
            client.send(request, HttpResponse.BodyHandlers.discarding());
            return "ok";
        } catch (Exception e) {
            LOG.log(Level.FINE, "Ollama probe failed: " + e.getMessage());
            return "error: connection failed";
        }
    }
}
