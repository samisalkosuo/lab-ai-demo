# ── Stage 1: Builder ──────────────────────────────────────────────────────────
FROM docker.io/node:26-alpine AS builder

WORKDIR /app

# Copy dependency manifests first for layer caching
COPY package.json package-lock.json* ./

# Install all dependencies (including devDependencies needed for build)
RUN npm ci

# Copy the rest of the source
COPY . .

# Pre-compile Carbon Design System SCSS to a flat CSS file.
# Next.js Turbopack cannot process Carbon's internal @forward/@use chains,
# so we compile it once here before handing off to next build.
RUN npm run build:carbon

# Build the Next.js application with standalone output
# No network calls happen at build time (all deps are in node_modules)
RUN npm run build

# ── Stage 2: Runtime ──────────────────────────────────────────────────────────
FROM node:26-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
# Disable Next.js telemetry
ENV NEXT_TELEMETRY_DISABLED=1

# Create a dedicated system user and group for Next.js
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy only the standalone output — this is a self-contained Node.js server
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Copy static assets
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Copy public assets
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
# Sample documents ingested into the built-in knowledge bases on first start.
# Not part of the standalone trace, so they are copied explicitly.
COPY --from=builder --chown=nextjs:nodejs /app/sample-documents ./sample-documents

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Start the standalone server — no internet access needed at runtime
CMD ["node", "server.js"]
