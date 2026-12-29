package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record BuildingInspectionMetadata(
        @JsonProperty("document") String document,
        @JsonProperty("document_type") String documentType,
        @JsonProperty("inspection_date") String inspectionDate,
        @JsonProperty("country") String country,
        @JsonProperty("municipality") String municipality,
        @JsonProperty("address") String address,
        @JsonProperty("inspector_name") String inspectorName,
        @JsonProperty("building_type") String buildingType,
        @JsonProperty("construction_year") Integer constructionYear,
        @JsonProperty("number_of_floors") Integer numberOfFloors,
        @JsonProperty("primary_materials") String primaryMaterials,
        @JsonProperty("title") String title,
        @JsonProperty("summary") String summary
) {
    public String toTextForEmbedding() {
        StringBuilder sb = new StringBuilder();
        if (title != null && !title.isBlank()) sb.append("Title: ").append(title).append("\n");
        if (summary != null && !summary.isBlank()) sb.append("Summary: ").append(summary).append("\n");
        if (buildingType != null && !buildingType.isBlank()) sb.append("Building Type: ").append(buildingType).append("\n");
        if (municipality != null && !municipality.isBlank()) sb.append("Municipality: ").append(municipality).append("\n");
        if (country != null && !country.isBlank()) sb.append("Country: ").append(country).append("\n");
        if (address != null && !address.isBlank()) sb.append("Address: ").append(address).append("\n");
        if (inspectorName != null && !inspectorName.isBlank()) sb.append("Inspector: ").append(inspectorName).append("\n");
        if (constructionYear != null) sb.append("Construction Year: ").append(constructionYear).append("\n");
        if (numberOfFloors != null) sb.append("Floors: ").append(numberOfFloors).append("\n");
        if (primaryMaterials != null && !primaryMaterials.isBlank()) sb.append("Materials: ").append(primaryMaterials).append("\n");
        if (inspectionDate != null && !inspectionDate.isBlank()) sb.append("Inspection Date: ").append(inspectionDate).append("\n");
        return sb.toString().trim();
    }
}
