package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record TrafficIncidentMetadata(
        @JsonProperty("document") String document,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("incident_date") String incidentDate,
        @JsonProperty("incident_time") String incidentTime,
        @JsonProperty("location") String location,
        @JsonProperty("municipality") String municipality,
        @JsonProperty("incident_number") String incidentNumber,
        @JsonProperty("incident_type") String incidentType,
        @JsonProperty("reporting_officer") String reportingOfficer,
        @JsonProperty("number_of_vehicles") Integer numberOfVehicles,
        @JsonProperty("weather_conditions") String weatherConditions,
        @JsonProperty("road_conditions") String roadConditions,
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (incidentType != null && !incidentType.isBlank()) sb.append("Incident Type: ").append(incidentType).append("\n");
        if (municipality != null && !municipality.isBlank()) sb.append("Municipality: ").append(municipality).append("\n");
        if (location != null && !location.isBlank()) sb.append("Location: ").append(location).append("\n");
        if (weatherConditions != null && !weatherConditions.isBlank()) sb.append("Weather: ").append(weatherConditions).append("\n");
        if (roadConditions != null && !roadConditions.isBlank()) sb.append("Road Conditions: ").append(roadConditions).append("\n");
        if (numberOfVehicles != null) sb.append("Number of Vehicles: ").append(numberOfVehicles).append("\n");
        if (incidentDate != null && !incidentDate.isBlank()) sb.append("Incident Date: ").append(incidentDate).append("\n");
        if (incidentTime != null && !incidentTime.isBlank()) sb.append("Incident Time: ").append(incidentTime).append("\n");
        return sb.toString().trim();
    }
}
