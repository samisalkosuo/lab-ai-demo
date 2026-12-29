package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record SocialServicesVisitMetadata(
        @JsonProperty("document") String document,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("visit_date") String visitDate,
        @JsonProperty("location") String location,
        @JsonProperty("address") String address,
        @JsonProperty("visit_type") String visitType,
        @JsonProperty("client_name") String clientName,
        @JsonProperty("case_severity") String caseSeverity,
        @JsonProperty("next_follow_up_date") String nextFollowUpDate,
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (visitType != null && !visitType.isBlank()) sb.append("Visit Type: ").append(visitType).append("\n");
        if (clientName != null && !clientName.isBlank()) sb.append("Client Name: ").append(clientName).append("\n");
        if (caseSeverity != null && !caseSeverity.isBlank()) sb.append("Case Severity: ").append(caseSeverity).append("\n");
        if (location != null && !location.isBlank()) sb.append("Location: ").append(location).append("\n");
        if (address != null && !address.isBlank()) sb.append("Address: ").append(address).append("\n");
        if (visitDate != null && !visitDate.isBlank()) sb.append("Visit Date: ").append(visitDate).append("\n");
        if (nextFollowUpDate != null && !nextFollowUpDate.isBlank()) sb.append("Next Follow Up: ").append(nextFollowUpDate).append("\n");
        return sb.toString().trim();
    }
}
