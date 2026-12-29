# ─── Stage 1: Build ────────────────────────────────────────────────────────────
FROM docker.io/maven:3.9-eclipse-temurin-21 AS builder

WORKDIR /build

# Cache dependency resolution separately from source compilation
COPY pom.xml .
RUN mvn dependency:go-offline -q

COPY src/ src/
RUN mvn package -DskipTests -q

# Pre-explode the WAR in the builder (full JDK has jar) so the runtime image
# (JRE-only, no jar/unzip) can run Db2TransferCli with a plain -cp.
RUN mkdir -p /build/target/cli && \
    cd /build/target/cli && \
    jar xf /build/target/ingestion-openliberty.war WEB-INF/classes WEB-INF/lib

# Fix line endings and mark scripts executable while still in the builder
RUN sed -i 's/\r//' /build/src/main/scripts/db2-export.sh /build/src/main/scripts/db2-import.sh /build/src/main/scripts/db2-reset.sh && \
    chmod +x /build/src/main/scripts/db2-export.sh /build/src/main/scripts/db2-import.sh /build/src/main/scripts/db2-reset.sh

# ─── Stage 2: Runtime ──────────────────────────────────────────────────────────
#FROM icr.io/appcafe/open-liberty:kernel-slim-java21-openj9-ubi
FROM icr.io/appcafe/open-liberty:26.0.0.9-full-java21-openj9-ubi-minimal AS runtime

# Application WAR
COPY --from=builder /build/target/ingestion-openliberty.war /config/apps/ingestion-openliberty.war

# Liberty server configuration
COPY --from=builder /build/src/main/liberty/config/server.xml /config/server.xml

# Db2 JDBC driver — placed under /config/resources which is owned by the Liberty user
# (the UBI image runs as non-root; /opt/ibm is not writable without switching to root)
RUN mkdir -p /config/resources/db2
COPY --from=builder /root/.m2/repository/com/ibm/db2/jcc/12.1.5.0/jcc-12.1.5.0.jar \
     /config/resources/db2/jcc.jar

# Copy the pre-exploded WAR content for CLI use (no jar/unzip needed at runtime)
COPY --from=builder /build/target/cli /config/apps/cli

# Install CLI helper scripts onto PATH
COPY --from=builder /build/src/main/scripts/db2-export.sh /usr/local/bin/db2-export.sh
COPY --from=builder /build/src/main/scripts/db2-import.sh /usr/local/bin/db2-import.sh
COPY --from=builder /build/src/main/scripts/db2-reset.sh /usr/local/bin/db2-reset.sh

# ── Default environment variables (override at docker run / k8s) ───────────────
ENV DB2_HOST=localhost \
    DB2_PORT=50000 \
    DB2_USER=db2inst1 \
    DB2_PASSWORD=changeme \
    DB2_DATABASE=ragdb \
    DOCLING_URL=http://localhost:5001 \
    OLLAMA_URL=http://localhost:8080 \
    OLLAMA_AUTH=admin:password \
    OLLAMA_EMBEDDING_MODEL=qwen3-embedding:8b \
    OLLAMA_CHAT_MODEL=qwen2.5:3b \
    EMBEDDING_DIMENSION=4096 \
    CLASSIFICATION_CATEGORIES=technical,legal,financial,general,other \
    CHUNK_MAX_TOKENS=512

EXPOSE 9080
