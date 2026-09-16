import { z } from "zod";
import { objectId, paginationSchema } from "./common.js";

const statusEnum = z.enum([
  "pending",
  "confirmed",
  "in_transit",
  "delivered",
  "cancelled",
]);

// E.164: leading "+" and 8–15 digits. Matches the User model regex.
const phoneE164 = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "phone must be E.164 (e.g. +256700000000)");

const partyEnum = z.enum(["company", "external"]);

// Dates from the date picker are calendar days, not timestamps. Store them
// at midday UTC so they render as the selected day in all supported timezones.
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
  .superRefine((value, ctx) => {
    const [year, month, day] = value.split("-").map(Number);
    const candidate = new Date(Date.UTC(year, month - 1, day, 12));
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      ctx.addIssue({ code: "custom", message: "date must be valid" });
    }
  })
  .transform((value) => new Date(`${value}T12:00:00.000Z`));

export const listTransactionsSchema = paginationSchema.extend({
  commodity: z.string().trim().min(1).optional(),
  status: statusEnum.optional(),
  type: z.enum(["buy", "sell"]).optional(),
});

export const createTransactionSchema = z.object({
  type: z.enum(["buy", "sell"]),
  commodity: z.string().trim().min(1),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().positive(),
  date: calendarDate.optional(),
  currency: z.string().trim().min(1).default("UGX"),
  fromMarket: objectId.optional(),
  toMarket: objectId.optional(),
  buyer: z.string().trim().min(1).optional(),
  seller: z.string().trim().min(1).optional(),
  // Party fields — mark whether each side is a company team member (an
  // existing User) or an external contact (may be created on the fly).
  buyerParty: partyEnum.optional(),
  sellerParty: partyEnum.optional(),
  buyerUserId: objectId.optional(),
  sellerUserId: objectId.optional(),
  buyerPhone: phoneE164.optional(),
  sellerPhone: phoneE164.optional(),
  buyerLocation: z.string().trim().max(200).optional(),
  sellerLocation: z.string().trim().max(200).optional(),
  status: statusEnum.optional(),
  notes: z.string().trim().max(2000).optional(),
  paymentMethod: z
    .enum(["mobile_money", "bank_transfer", "cash", "cheque"])
    .optional(),
  paymentProvider: z.string().trim().min(1).optional(),
  paymentPaidBy: z.string().trim().min(1).optional(),
  paymentPaidTo: z.string().trim().min(1).optional(),
});

export const updateTransactionSchema = z
  .object({
    status: statusEnum.optional(),
    date: calendarDate.optional(),
    buyer: z.string().trim().min(1).nullable().optional(),
    seller: z.string().trim().min(1).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "at least one field must be provided",
  });

export const transactionIdSchema = z.object({ id: objectId });
