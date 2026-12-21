import "dotenv/config";
import mongoose from "mongoose";
import Input from "./models/Input.js";
import { INPUT_META } from "./intel/cropInputs.js";
import { assertNotProd } from "./lib/seedGuard.js";

async function seed() {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/uganda-markets";
  assertNotProd(uri, { scriptName: "seed:inputs" });
  await mongoose.connect(uri);
  for (const [key, meta] of Object.entries(INPUT_META)) {
    await Input.updateOne({ key }, { $set: meta, $setOnInsert: { key } }, { upsert: true });
  }
  console.log(`Seeded ${Object.keys(INPUT_META).length} inputs`);
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
