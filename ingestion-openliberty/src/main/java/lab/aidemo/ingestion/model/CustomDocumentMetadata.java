package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record CustomDocumentMetadata(
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary,
        @JsonProperty("language") String language,
        @JsonProperty("content_date") String contentDate,
        @JsonProperty("end_date") String endDate,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("author_names") String authorNames,
        @JsonProperty("organizations") String organizations,
        @JsonProperty("location") String location,
        @JsonProperty("reference_number") String referenceNumber,
        @JsonProperty("keywords") String keywords,
        @JsonProperty("persons_mentioned") String personsMentioned
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (language != null && !language.isBlank()) sb.append("Language: ").append(language).append("\n");
        if (contentDate != null && !contentDate.isBlank()) sb.append("Content Date: ").append(contentDate).append("\n");
        if (endDate != null && !endDate.isBlank()) sb.append("End Date: ").append(endDate).append("\n");
        if (documentType != null && !documentType.isBlank()) sb.append("Document Type: ").append(documentType).append("\n");
        if (authorNames != null && !authorNames.isBlank()) sb.append("Authors: ").append(authorNames).append("\n");
        if (organizations != null && !organizations.isBlank()) sb.append("Organizations: ").append(organizations).append("\n");
        if (location != null && !location.isBlank()) sb.append("Location: ").append(location).append("\n");
        if (referenceNumber != null && !referenceNumber.isBlank()) sb.append("Reference Number: ").append(referenceNumber).append("\n");
        if (keywords != null && !keywords.isBlank()) sb.append("Keywords: ").append(keywords).append("\n");
        if (personsMentioned != null && !personsMentioned.isBlank()) sb.append("Persons Mentioned: ").append(personsMentioned).append("\n");
        return sb.toString().trim();
    }

    public static CustomDocumentMetadata empty() {
        return new CustomDocumentMetadata(
                null, null, null, null, null, null,
                null, null, null, null, null, null
        );
    }
}
