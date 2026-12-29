package lab.aidemo.ingestion.resource;

import lab.aidemo.ingestion.db.Db2Store;
import lab.aidemo.ingestion.embedding.OllamaEmbeddingClient;
import lab.aidemo.ingestion.model.ErrorResponse;
import lab.aidemo.ingestion.model.HybridSearchRequest;
import lab.aidemo.ingestion.model.KeywordSearchRequest;
import lab.aidemo.ingestion.model.SearchResultItem;
import lab.aidemo.ingestion.model.SemanticSearchRequest;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.stream.Collectors;

/**
 * JAX-RS resource for the /search endpoints.
 */
@Path("/search")
@ApplicationScoped
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
public class SearchResource {

    private static final Logger LOG = Logger.getLogger(SearchResource.class.getName());

    @Inject
    Db2Store db2Store;

    @Inject
    OllamaEmbeddingClient embeddingClient;

    // -------------------------------------------------------------------------
    // POST /search/semantic
    // -------------------------------------------------------------------------

    @POST
    @Path("/semantic")
    public Response semanticSearch(SemanticSearchRequest req) {
        if (req == null || req.query() == null || req.query().isBlank()) {
            return Response.status(400).entity(new ErrorResponse("query is required")).build();
        }

        if (req.text() != null && !req.text().isBlank()
                && (req.category() == null || req.category().isBlank())) {
            return Response.status(400)
                    .entity(new ErrorResponse("category is required when text is provided")).build();
        }

        // Validate filters: require category, reject unknown keys
        Map<String, String> filters = req.filters();
        if (filters != null && !filters.isEmpty()) {
            if (req.category() == null || req.category().isBlank()) {
                return Response.status(400)
                        .entity(new ErrorResponse("category is required when filters are provided")).build();
            }
            Map<String, String> whitelist = Db2Store.filterWhitelistFor(req.category());
            List<String> unknownKeys = filters.keySet().stream()
                    .filter(k -> !whitelist.containsKey(k))
                    .collect(Collectors.toList());
            if (!unknownKeys.isEmpty()) {
                return Response.status(400)
                        .entity(new ErrorResponse("Unknown filter key(s) for category '"
                                + req.category() + "': " + unknownKeys
                                + ". Allowed: " + whitelist.keySet()))
                        .build();
            }
        }

        int topK = clamp(req.topK(), 1, 100, 5);

        List<List<Double>> embeddings;
        try {
            embeddings = embeddingClient.embed(List.of(req.query()));
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Embedding request failed: " + e.getMessage(), e);
            return Response.status(502).entity(new ErrorResponse("Embedding service error: " + e.getMessage())).build();
        }

        try {
            List<SearchResultItem> results = db2Store.semanticSearch(
                    embeddings.get(0), topK, req.category(),
                    req.documentId(), filters, req.text());
            return Response.ok(results).build();
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "semanticSearch DB error: " + e.getMessage(), e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }
    }

    // -------------------------------------------------------------------------
    // POST /search/keyword
    // -------------------------------------------------------------------------

    @POST
    @Path("/keyword")
    public Response keywordSearch(KeywordSearchRequest req) {
        if (req == null || req.query() == null || req.query().isBlank()) {
            return Response.status(400).entity(new ErrorResponse("query is required")).build();
        }

        List<String> terms = Arrays.stream(req.query().split("\\s+"))
                .filter(t -> !t.isBlank())
                .collect(Collectors.toList());
        if (terms.isEmpty()) {
            return Response.status(400).entity(new ErrorResponse("query must contain at least one term")).build();
        }

        int topK = clamp(req.topK(), 1, 100, 20);
        String mode = req.mode() != null ? req.mode() : "and";

        try {
            List<SearchResultItem> results = db2Store.keywordSearch(terms, topK, req.category(), mode);
            return Response.ok(results).build();
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "keywordSearch DB error: " + e.getMessage(), e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }
    }

    // -------------------------------------------------------------------------
    // POST /search/hybrid
    // -------------------------------------------------------------------------

    @POST
    @Path("/hybrid")
    public Response hybridSearch(HybridSearchRequest req) {
        if (req == null || req.query() == null || req.query().isBlank()) {
            return Response.status(400).entity(new ErrorResponse("query is required")).build();
        }

        int topK = clamp(req.topK(), 1, 50, 10);
        int subTopK = topK * 3;
        String mode = req.mode() != null ? req.mode() : "and";

        List<String> terms = Arrays.stream(req.query().split("\\s+"))
                .filter(t -> !t.isBlank())
                .collect(Collectors.toList());

        // Embed the query
        List<List<Double>> embeddings;
        try {
            embeddings = embeddingClient.embed(List.of(req.query()));
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Embedding request failed: " + e.getMessage(), e);
            return Response.status(502).entity(new ErrorResponse("Embedding service error: " + e.getMessage())).build();
        }

        try {
            List<SearchResultItem> semanticResults = db2Store.semanticSearch(
                    embeddings.get(0), subTopK, req.category());

            if (terms.isEmpty()) {
                // No terms to keyword-search — return semantic results trimmed to topK
                return Response.ok(semanticResults.subList(0, Math.min(topK, semanticResults.size()))).build();
            }

            // Keyword sub-search always uses "or" internally per spec
            List<SearchResultItem> keywordResults = db2Store.keywordSearch(
                    terms, subTopK, req.category(), "or");

            List<SearchResultItem> merged = mergeResults(semanticResults, keywordResults, mode, topK);
            return Response.ok(merged).build();

        } catch (Exception e) {
            LOG.log(Level.SEVERE, "hybridSearch DB error: " + e.getMessage(), e);
            return Response.status(500).entity(new ErrorResponse("Database error: " + e.getMessage())).build();
        }
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Merges semantic and keyword results.
     * AND mode: only semantic results whose chunk_id is also in the keyword result set.
     * OR mode:  all semantic results first (with score), then keyword-only results (score=null).
     * Result is trimmed to topK.
     */
    private static List<SearchResultItem> mergeResults(
            List<SearchResultItem> semantic,
            List<SearchResultItem> keyword,
            String mode,
            int topK) {

        Set<String> keywordIds = keyword.stream()
                .map(SearchResultItem::chunkId)
                .collect(Collectors.toCollection(LinkedHashSet::new));

        List<SearchResultItem> merged = new ArrayList<>();

        if ("or".equalsIgnoreCase(mode)) {
            // All semantic results first (preserving score order)
            merged.addAll(semantic);
            // Then keyword-only results not already in semantic set
            Set<String> semanticIds = semantic.stream()
                    .map(SearchResultItem::chunkId)
                    .collect(Collectors.toSet());
            for (SearchResultItem k : keyword) {
                if (!semanticIds.contains(k.chunkId())) {
                    merged.add(new SearchResultItem(
                            k.chunkId(), k.documentId(), null, k.content(), k.metadata()));
                }
            }
        } else {
            // AND mode: intersection — semantic results that are also in keyword result set
            for (SearchResultItem s : semantic) {
                if (keywordIds.contains(s.chunkId())) {
                    merged.add(s);
                }
            }
        }

        return merged.subList(0, Math.min(topK, merged.size()));
    }

    /**
     * Clamps a nullable Integer to [min, max], returning {@code defaultVal} when null.
     */
    private static int clamp(Integer value, int min, int max, int defaultVal) {
        if (value == null) return defaultVal;
        return Math.min(Math.max(value, min), max);
    }
}
