package lab.aidemo.ingestion.speaches;

public record SpeachesResult(
        String text,
        String srt,
        String vtt,
        String rawJson,
        String language,
        Double duration,
        String model
) {}
