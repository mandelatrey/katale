import { z } from "zod";
import { objectId, paginationSchema } from "./common.js";

const E164 = /^\+[1-9]\d{7,14}$/;

// Empty strings from optional form fields are treated as "not provided".
const blankToUndefined = (v) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optionalText = (max) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

const cropSchema = z.object({
  crop: z.string().trim().min(1, "crop is required").max(80),
  readyDate: z.preprocess(blankToUndefined, z.coerce.date().optional()),
});

const contactSchema = z.object({
  name: z.string().trim().min(1, "contact name is required").max(120),
  phoneE164: z
    .string()
    .trim()
    .regex(E164, "must be a valid E.164 number (e.g. +256700000000)"),
  role: optionalText(80),
});

const cropsSchema = z
  .array(cropSchema)
  .max(50)
  .refine(
    (crops) =>
      new Set(crops.map((c) => c.crop.toLowerCase())).size === crops.length,
    "each crop can only be listed once",
  );

// No defaults here: Zod 4 applies a default even when the field is wrapped in
// .optional(), which would wipe stored values on a partial update.
const networkFields = {
  name: z.string().trim().min(1, "name is required").max(160),
  location: z.string().trim().min(1, "location is required").max(200),
  crops: cropsSchema,
  notes: optionalText(4000),
  contact: contactSchema,
};

export const createFarmerNetworkSchema = z.object({
  ...networkFields,
  crops: cropsSchema.default([]),
});

// Updates replace whole fields (the edit form sends the full record), but any
// field may be omitted.
export const updateFarmerNetworkSchema = z
  .object({ id: objectId })
  .extend(
    Object.fromEntries(
      Object.entries(networkFields).map(([k, v]) => [k, v.optional()]),
    ),
  );

export const farmerNetworkIdSchema = z.object({ id: objectId });

export const listFarmerNetworksSchema = paginationSchema.extend({
  q: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  crop: z.preprocess(blankToUndefined, z.string().trim().max(80).optional()),
  // Only networks with at least one crop ready between today and this many
  // days from now.
  readyWithinDays: z.coerce.number().int().positive().max(365).optional(),
});
