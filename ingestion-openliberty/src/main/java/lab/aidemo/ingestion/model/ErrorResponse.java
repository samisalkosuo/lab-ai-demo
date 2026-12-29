package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Standard HTTP error response body.
 */
public record ErrorResponse(
        @JsonProperty("error") String error
) {}
