// Registry of scheduled jobs, keyed by name. Each job is
// { name, step(cursor, ctx) → { cursor, done, counts? } }.
// The weather, prices and alerts jobs register themselves here.
export const JOBS = {};

/** Run order for the local scheduler. */
export const JOB_ORDER = ["weather", "prices", "alerts"];
