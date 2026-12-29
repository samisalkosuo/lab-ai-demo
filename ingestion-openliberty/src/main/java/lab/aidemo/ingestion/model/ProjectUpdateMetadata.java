package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record ProjectUpdateMetadata(
        @JsonProperty("document") String document,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("project_title") String projectTitle,
        @JsonProperty("company_name") String companyName,
        @JsonProperty("report_date") String reportDate,
        @JsonProperty("reporting_period") String reportingPeriod,
        @JsonProperty("quarter") String quarter,
        @JsonProperty("project_manager") String projectManager,
        @JsonProperty("percentage_complete") Integer percentageComplete,
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (projectTitle != null && !projectTitle.isBlank()) sb.append("Project: ").append(projectTitle).append("\n");
        if (companyName != null && !companyName.isBlank()) sb.append("Company: ").append(companyName).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (quarter != null && !quarter.isBlank()) sb.append("Quarter: ").append(quarter).append("\n");
        if (reportingPeriod != null && !reportingPeriod.isBlank()) sb.append("Period: ").append(reportingPeriod).append("\n");
        if (percentageComplete != null) sb.append("Percentage Complete: ").append(percentageComplete).append("%\n");
        if (projectManager != null && !projectManager.isBlank()) sb.append("Project Manager: ").append(projectManager).append("\n");
        if (reportDate != null && !reportDate.isBlank()) sb.append("Report Date: ").append(reportDate).append("\n");
        return sb.toString().trim();
    }
}
