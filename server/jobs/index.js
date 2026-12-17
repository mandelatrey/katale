// Registry of scheduled jobs, keyed by name. Each job is
// { name, step(cursor, ctx) → { cursor, done, counts? } }.
import { weatherJob } from "./weather.js";
import { pricesJob } from "./prices.js";
import { alertsJob } from "./alerts.js";

export const JOBS = {};
JOBS.weather = weatherJob;
JOBS.prices = pricesJob;
JOBS.alerts = alertsJob;

/** Run order for the local scheduler. */
export const JOB_ORDER = ["weather", "prices", "alerts"];
