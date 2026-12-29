package lab.aidemo.ingestion.classifier;

import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.llm.OllamaLlmClient;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.util.List;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * CDI bean that classifies document text into a known category.
 * <p>
 * Classification rules:
 * <ul>
 *   <li>{@code null} supplied → returns {@code "none"}</li>
 *   <li>{@code "llm"} (case-insensitive) → delegates to the LLM; falls back to {@code "general"} on error</li>
 *   <li>Any other value → normalised against known categories; returned as-is if unknown</li>
 * </ul>
 */
@ApplicationScoped
public class Classifier {

    private static final Logger LOG = Logger.getLogger(Classifier.class.getName());

    @Inject
    AppConfig config;

    @Inject
    OllamaLlmClient llmClient;

    /**
     * Classifies document text into a category.
     *
     * @param textSample a representative text sample from the document (≤1000 chars recommended)
     * @param supplied   the classification hint passed by the caller — may be {@code null},
     *                   {@code "llm"}, or an explicit category string
     * @return a category string
     */
    public String classify(String textSample, String supplied) {
        if (supplied == null) {
            return "none";
        }

        if (supplied.trim().equalsIgnoreCase("llm")) {
            return classifyWithLlm(textSample);
        }

        return normalise(supplied, config.getKnownCategories());
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private String classifyWithLlm(String textSample) {
        List<String> categories = config.getKnownCategories();
        String prompt = "Classify the following text into exactly one category from this list: "
                + String.join(", ", categories)
                + ". Reply with only the category name, nothing else.\n\nText:\n"
                + textSample;
        try {
            String raw = llmClient.generate(prompt);
            return normalise(raw, categories);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "LLM classification failed, falling back to 'general'", e);
            return "general";
        }
    }

    /**
     * Normalises a candidate string against the known categories list.
     * If the lowercased, trimmed value matches a known category, that canonical value is returned.
     * Otherwise the trimmed original input is returned as-is.
     */
    private static String normalise(String candidate, List<String> knownCategories) {
        String trimmed = candidate.trim().toLowerCase();
        for (String known : knownCategories) {
            if (known.equals(trimmed)) {
                return known;
            }
        }
        return candidate.trim();
    }
}
