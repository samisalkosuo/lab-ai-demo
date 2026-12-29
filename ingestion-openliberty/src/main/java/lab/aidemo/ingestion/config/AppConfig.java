package lab.aidemo.ingestion.config;

import jakarta.enterprise.context.ApplicationScoped;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import jakarta.inject.Inject;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/**
 * CDI application-scoped bean that exposes all configuration values
 * read from environment variables via MicroProfile Config.
 */
@ApplicationScoped
public class AppConfig {

    @Inject
    @ConfigProperty(name = "DB2_HOST", defaultValue = "localhost")
    String db2Host;

    @Inject
    @ConfigProperty(name = "DB2_PORT", defaultValue = "50000")
    String db2Port;

    @Inject
    @ConfigProperty(name = "DB2_USER", defaultValue = "db2inst1")
    String db2User;

    @Inject
    @ConfigProperty(name = "DB2_PASSWORD")
    String db2Password;

    @Inject
    @ConfigProperty(name = "DB2_DATABASE", defaultValue = "ragdb")
    String db2Database;

    @Inject
    @ConfigProperty(name = "DOCLING_URL", defaultValue = "http://localhost:5001")
    String doclingUrl;

    @Inject
    @ConfigProperty(name = "SPEACHES_URL", defaultValue = "http://localhost:8000")
    String speachesUrl;

    @Inject
    @ConfigProperty(name = "STORE_MEDIA_FILES", defaultValue = "false")
    boolean storeMediaFiles;

    @Inject
    @ConfigProperty(name = "SPEACHES_DEFAULT_MODEL")
    Optional<String> speachesDefaultModel;

    @Inject
    @ConfigProperty(name = "OLLAMA_URL", defaultValue = "http://localhost:8080")
    String ollamaUrl;

    @Inject
    @ConfigProperty(name = "OLLAMA_AUTH", defaultValue = "admin:password")
    String ollamaAuth;

    @Inject
    @ConfigProperty(name = "OLLAMA_EMBEDDING_MODEL", defaultValue = "qwen3-embedding:8b")
    String ollamaEmbeddingModel;

    @Inject
    @ConfigProperty(name = "OLLAMA_CHAT_MODEL", defaultValue = "qwen2.5:3b")
    String ollamaChatModel;

    @Inject
    @ConfigProperty(name = "EMBEDDING_DIMENSION", defaultValue = "4096")
    int embeddingDimension;

    @Inject
    @ConfigProperty(name = "CLASSIFICATION_CATEGORIES", defaultValue = "technical,legal,financial,general,other")
    String classificationCategories;

    @Inject
    @ConfigProperty(name = "CHUNK_MAX_TOKENS", defaultValue = "512")
    int chunkMaxTokens;

    // --- Getters ---

    public String getDb2Host() { return db2Host; }
    public String getDb2Port() { return db2Port; }
    public String getDb2User() { return db2User; }
    public String getDb2Password() { return db2Password; }
    public String getDb2Database() { return db2Database; }
    public String getDoclingUrl() { return doclingUrl; }
    public String getSpeachesUrl() { return speachesUrl; }
    public boolean isStoreMediaFiles() { return storeMediaFiles; }
    public String getSpeachesDefaultModel() {
        return speachesDefaultModel.filter(s -> !s.isBlank() && !"auto".equalsIgnoreCase(s.trim())).orElse(null);
    }
    public String getOllamaUrl() { return ollamaUrl; }
    public String getOllamaAuth() { return ollamaAuth; }
    public String getOllamaEmbeddingModel() { return ollamaEmbeddingModel; }
    public String getOllamaChatModel() { return ollamaChatModel; }
    public int getEmbeddingDimension() { return embeddingDimension; }
    public String getClassificationCategories() { return classificationCategories; }
    public int getChunkMaxTokens() { return chunkMaxTokens; }

    // --- Helper methods ---

    /**
     * Returns the username part of {@code OLLAMA_AUTH} (everything before the first colon).
     */
    public String getOllamaAuthUser() {
        int colon = ollamaAuth.indexOf(':');
        return colon >= 0 ? ollamaAuth.substring(0, colon) : ollamaAuth;
    }

    /**
     * Returns the password part of {@code OLLAMA_AUTH} (everything after the first colon).
     */
    public String getOllamaAuthPassword() {
        int colon = ollamaAuth.indexOf(':');
        return colon >= 0 ? ollamaAuth.substring(colon + 1) : "";
    }

    /**
     * Returns the known classification categories as a trimmed, lowercased list.
     */
    public List<String> getKnownCategories() {
        return Arrays.stream(classificationCategories.split(","))
                .map(String::trim)
                .map(String::toLowerCase)
                .filter(s -> !s.isEmpty())
                .toList();
    }
}
