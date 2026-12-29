package lab.aidemo.ingestion.docling;

public class DoclingException extends RuntimeException {

    public DoclingException(String message) {
        super(message);
    }

    public DoclingException(String message, Throwable cause) {
        super(message, cause);
    }
}
