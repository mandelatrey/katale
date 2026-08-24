// Local-only helper: create (or reset the password of) an admin user so
// you can log in on a freshly seeded dev DB.
//
// Usage:
//   ADMIN_PHONE=+256704006007 ADMIN_PASSWORD=changeme npm run create:admin
//
// If ADMIN_PHONE / ADMIN_PASSWORD are omitted, sensible defaults are used
// (see below). The script refuses to run against an Atlas URI unless
// FORCE_SEED=1 — same guard as the seed scripts.

import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import { assertNotProd } from "../lib/seedGuard.js";

const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://localhost:27017/uganda-markets";

const NAME = process.env.ADMIN_NAME || "Local Admin";
const PHONE = process.env.ADMIN_PHONE || "+256700000000";
const PASSWORD = process.env.ADMIN_PASSWORD || "password123";

const PHONE_RE = /^\+[1-9]\d{7,14}$/;

async function main() {
  assertNotProd(MONGODB_URI, { scriptName: "create:admin" });

  if (!PHONE_RE.test(PHONE)) {
    console.error(
      `[create:admin] ADMIN_PHONE must be E.164 (e.g. +256700000000). Got: ${PHONE}`,
    );
    process.exit(1);
  }
  if (PASSWORD.length < 8) {
    console.error("[create:admin] ADMIN_PASSWORD must be at least 8 characters");
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI);
  console.log("[create:admin] connected to", MONGODB_URI);

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const existing = await User.findOne({ phoneE164: PHONE });

  if (existing) {
    existing.role = "admin";
    existing.name = NAME;
    existing.passwordHash = passwordHash;
    existing.active = true;
    existing.phoneVerified = true;
    await existing.save();
    console.log(`[create:admin] reset admin ${PHONE} (${NAME})`);
  } else {
    await User.create({
      name: NAME,
      phoneE164: PHONE,
      role: "admin",
      passwordHash,
      phoneVerified: true,
      active: true,
    });
    console.log(`[create:admin] created admin ${PHONE} (${NAME})`);
  }

  console.log(`[create:admin] log in with phone ${PHONE} + the password you set`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("[create:admin] failed:", err);
  process.exit(1);
});
