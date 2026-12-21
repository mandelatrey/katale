import "dotenv/config";
import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import marketRoutes from "./routes/markets.js";
import priceRoutes from "./routes/prices.js";
import insightRoutes from "./routes/insights.js";
import transactionRoutes from "./routes/transactions.js";
import paymentRoutes from "./routes/payments.js";
import reportRoutes from "./routes/reports.js";
import statementRoutes from "./routes/statements.js";
import whatsappRoutes from "./whatsapp/index.js";
import intelligenceRoutes from "./routes/intelligence.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import commodityRoutes from "./routes/commodities.js";
import farmerNetworkRoutes from "./routes/farmerNetworks.js";
import intelRoutes from "./routes/intel.js";
import jobsRoutes from "./routes/jobs.js";
import { startLocalScheduler } from "./jobs/scheduler.js";
import { ensureDb, describeDbError } from "./lib/db.js";

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ verify: (req, _res, buffer) => { req.rawBody = Buffer.from(buffer); } }));

// WhatsApp webhooks must be acknowledged without waiting for the database.
// Meta retries deliveries that are slow to be acknowledged.
// The webhook connects itself, after the ack (see whatsapp/index.js).
app.use("/api/whatsapp", whatsappRoutes);

// Every other route waits for the database. See lib/db.js.
app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error("[mongo] connect failed:", describeDbError(err));
    res.status(503).json({ error: "Database temporarily unavailable" });
  }
});

// Cron-triggered jobs: guarded by CRON_SECRET inside the router.
app.use("/api/jobs", jobsRoutes);

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/commodities", commodityRoutes);
app.use("/api/markets", marketRoutes);
app.use("/api/prices", priceRoutes);
app.use("/api/insights", insightRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/statements", statementRoutes);
app.use("/api/farmer-networks", farmerNetworkRoutes);
app.use("/api/intel", intelRoutes);
app.use("/api/intelligence", intelligenceRoutes);

app.get("/api/health", (req, res) => {
  const dbState = ["disconnected", "connected", "connecting", "disconnecting"];
  res.json({
    status: "ok",
    db: dbState[mongoose.connection.readyState] ?? "unknown",
    timestamp: new Date(),
  });
});

function startServer(port) {
  if (process.env.VERCEL) {
    // Vercel environment detected — skip internal server listener
    return;
  }

  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use. Try: kill $(lsof -t -i:${port})`,
      );
      process.exit(1);
    }
    throw err;
  });
}

// Start the HTTP server immediately — it does not need MongoDB to accept
// requests. DB-dependent routes await ensureDb() via middleware.
startServer(PORT);

// Warm the connection at boot so the first request doesn't pay the full
// cost. Failures are surfaced per-request by the middleware above.
ensureDb().catch((err) => {
  console.error("[mongo] warmup failed:", describeDbError(err));
});

// Local-only timer for testing jobs without Vercel Cron. `npm run dev` starts
// the server twice, so dev:webhook sets JOBS_SCHEDULER=off.
if (process.env.JOBS_EVERY && process.env.JOBS_SCHEDULER !== "off" && process.env.NODE_ENV !== "production") {
  startLocalScheduler(process.env.JOBS_EVERY);
}

export default app;
