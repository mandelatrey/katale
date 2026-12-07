// MongoDB connection shared by the API middleware and the WhatsApp webhook.
//
// Serverless cold starts hit the app before mongoose has finished
// connecting, and on Vercel a frozen container can wake with a connection
// Atlas has already closed. Without a live connection mongoose buffers
// each query for 10 s and then throws, so every caller awaits ensureDb()
// first. It checks readyState each time and reconnects when needed.

import mongoose from "mongoose";

const LOCAL_URI = "mongodb://localhost:27017/uganda-markets";
const STATES = ["disconnected", "connected", "connecting", "disconnecting"];

let mongoReady = null;
let lastConnectError = null;

function mongoUri() {
  return process.env.MONGODB_URI || LOCAL_URI;
}

/** The URI with any user:password removed, for logs. */
export function redactedUri(uri = mongoUri()) {
  return uri.replace(/\/\/[^@/]*@/, "//***@");
}

export function ensureDb() {
  const state = mongoose.connection.readyState;
  // 1 = connected, 2 = connecting. Anything else means we must (re)connect.
  if (state === 1) return Promise.resolve(mongoose.connection);
  if (state === 2 && mongoReady) return mongoReady;

  mongoReady = mongoose
    .connect(mongoUri(), {
      maxPoolSize: 10,
      minPoolSize: 2,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      serverSelectionTimeoutMS: 15000,
    })
    .then(() => {
      console.log("[mongo] MongoDB connected to", redactedUri());
      lastConnectError = null;
      return mongoose.connection;
    })
    .catch((err) => {
      mongoReady = null; // let the next caller retry
      lastConnectError = err;
      throw err;
    });
  return mongoReady;
}

/**
 * A connection failure as one log-safe line, with what to check.
 * Never includes the URI's credentials.
 */
export function describeDbError(err) {
  const raw = String(err?.message ?? err).replace(/\/\/[^@/\s]*@/g, "//***@");
  const msg = raw.slice(0, 300);
  if (!process.env.MONGODB_URI && process.env.VERCEL) {
    return `${msg} — MONGODB_URI is not set on this deployment, so it tried localhost`;
  }
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(raw)) {
    return `${msg} — the host in MONGODB_URI could not be resolved; check the cluster address`;
  }
  if (/auth(entication)? failed|bad auth/i.test(raw)) {
    return `${msg} — MongoDB rejected the user or password in MONGODB_URI`;
  }
  if (/whitelist|not authorized to access|Could not connect to any servers|Server selection timed out/i.test(raw)) {
    return `${msg} — the cluster refused or did not answer; in Atlas → Network Access, allow 0.0.0.0/0 (Vercel has no fixed IPs) and check the cluster is not paused`;
  }
  return msg;
}

/** Connection state, connecting first if needed (bounded by timeoutMs). */
export async function dbStatus({ timeoutMs = 8000 } = {}) {
  let timer;
  try {
    await Promise.race([
      ensureDb(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no connection after ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
    return { state: "connected" };
  } catch (err) {
    // A timeout here says less than the driver's own error, if there is one.
    return {
      state: STATES[mongoose.connection.readyState] ?? "unknown",
      error: describeDbError(lastConnectError ?? err),
    };
  } finally {
    clearTimeout(timer);
  }
}

mongoose.connection.on("disconnected", () => {
  console.warn("[mongo] MongoDB disconnected — the next request reconnects");
  mongoReady = null;
});
