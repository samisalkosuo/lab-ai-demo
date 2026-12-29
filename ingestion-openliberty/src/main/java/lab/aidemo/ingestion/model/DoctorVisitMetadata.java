package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record DoctorVisitMetadata(
        @JsonProperty("document") String document,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("visit_date") String visitDate,
        @JsonProperty("location") String location,
        @JsonProperty("patient_age") Integer patientAge,
        @JsonProperty("patient_gender") String patientGender,
        @JsonProperty("severity_level") String severityLevel,
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (location != null && !location.isBlank()) sb.append("Location: ").append(location).append("\n");
        if (patientAge != null) sb.append("Patient Age: ").append(patientAge).append("\n");
        if (patientGender != null && !patientGender.isBlank()) sb.append("Patient Gender: ").append(patientGender).append("\n");
        if (severityLevel != null && !severityLevel.isBlank()) sb.append("Severity: ").append(severityLevel).append("\n");
        if (visitDate != null && !visitDate.isBlank()) sb.append("Visit Date: ").append(visitDate).append("\n");
        return sb.toString().trim();
    }
}
