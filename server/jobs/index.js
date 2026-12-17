// Registry of scheduled jobs, keyed by name. Each job is
// { name, step(cursor, ctx) → { cursor, done, counts? } }.
import { weatherJob } from "./weather.js";

export const JOBS = {};
JOBS.weather = weatherJob;

/** Run order for the local scheduler. */
export const JOB_ORDER = ["weather", "prices", "alerts"];
