// Defense-in-depth guard for seed scripts. The seed scripts call
// deleteMany({}) on top-level collections — running one against the
// production Atlas URI would wipe real customer data.
//
// This helper refuses to run when the MONGODB_URI looks like an Atlas
// connection string (mongodb+srv://) OR contains one of the configured
// production host patterns, unless the caller opts in explicitly with
// FORCE_SEED=1.
export function assertNotProd(uri, { scriptName = "seed" } = {}) {
  if (process.env.FORCE_SEED === "1") return;
  if (!uri) return;

  const looksAtlas = /^mongodb\+srv:/i.test(uri);
  // Add specific hostnames here if you want to block them by name too.
  // Kept empty by default — the mongodb+srv scheme is the reliable
  // signal that this is a hosted (production) cluster.
  const prodHostPatterns = [];
  const matchesProdHost = prodHostPatterns.some((h) => uri.includes(h));

  if (looksAtlas || matchesProdHost) {
    const redacted = uri.replace(/\/\/[^@]+@/, "//***@");
    console.error(
      `\n[${scriptName}] refusing to run against what looks like a production database:\n` +
        `  ${redacted}\n\n` +
        `This script calls deleteMany({}) on top-level collections. If you\n` +
        `really do want to reseed a hosted cluster, set FORCE_SEED=1 and\n` +
        `re-run. For local development, point MONGODB_URI at your Docker\n` +
        `Mongo instance (see docker-compose.yml at the repo root).\n`,
    );
    process.exit(1);
  }
}
