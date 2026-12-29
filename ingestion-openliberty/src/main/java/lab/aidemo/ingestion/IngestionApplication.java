package lab.aidemo.ingestion;

import jakarta.ws.rs.ApplicationPath;
import jakarta.ws.rs.core.Application;

/**
 * JAX-RS application activator.
 *
 * <p>{@code @ApplicationPath("/")} mounts all JAX-RS resources at the context
 * root so that, for example, {@code GET /health} is reachable at
 * {@code http://host:9080/health}.</p>
 */
@ApplicationPath("/")
public class IngestionApplication extends Application {
}
