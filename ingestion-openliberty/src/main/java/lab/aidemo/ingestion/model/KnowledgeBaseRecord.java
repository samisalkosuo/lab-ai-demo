package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.json.bind.annotation.JsonbProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record KnowledgeBaseRecord(
        @JsonProperty("id") String id,
        @JsonProperty("slug") String slug,
        @JsonProperty("name") String name,
        @JsonProperty("description") String description,
        @JsonProperty("stored_category") @JsonbProperty("stored_category") String storedCategory,
        @JsonProperty("icon") String icon,
        @JsonProperty("is_seeded") @JsonbProperty("is_seeded") boolean isSeeded,
        @JsonProperty("is_shared") @JsonbProperty("is_shared") boolean isShared,
        @JsonProperty("created_by") @JsonbProperty("created_by") String createdBy,
        @JsonProperty("created_at") @JsonbProperty("created_at") String createdAt,
        @JsonProperty("document_count") @JsonbProperty("document_count") int documentCount
) {
    public KnowledgeBaseRecord(String id, String slug, String name, String description,
                               String storedCategory, String icon, boolean isSeeded,
                               boolean isShared, String createdBy, String createdAt) {
        this(id, slug, name, description, storedCategory, icon, isSeeded, isShared, createdBy, createdAt, 0);
    }

    public KnowledgeBaseRecord(String id, String slug, String name, String description,
                               String storedCategory, String icon, boolean isSeeded, String createdAt) {
        this(id, slug, name, description, storedCategory, icon, isSeeded, false, null, createdAt, 0);
    }
}
