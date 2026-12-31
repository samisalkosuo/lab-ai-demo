/**
 * Next.js instrumentation hook: runs once when the server process starts.
 * Starts the background seeding of the built-in Knowledge Bases with the sample documents.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { startSampleSeeding } = await import("@/lib/ingestion/sampleSeeder");
  startSampleSeeding();
}
