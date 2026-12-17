// Tool surface for the WhatsApp AI middleware.
//
// Each entry has:
//   definition: tool schema in Anthropic format (name, description, input_schema)
//   handler:    async (input, ctx) => any
//
// Gemini-compatible declarations are derived automatically via
// toGeminiSchema() and exported as geminiToolDeclarations.
//
// `ctx` matches the agent's call context: { actor, user, message, session }.
// Handlers translate between the LLM's tool inputs and the MCP resource layer
// (server/mcp.js), which provides a unified interface to all service functions.

import {
  getLatestPrices,
  getPriceHistory,
  comparePrices,
  getTransportPrice,
  getMarkets,
  getNearbyMarkets,
  getMarketById,
  getPayments,
  getTransactions,
  getTransactionById,
  createTransaction,
  updateTransaction,
  getInsights,
  getStatements,
  getReports,
  getSourcingDemand,
} from "../mcp.js";
import Payment from "../models/Payment.js";
import Transaction from "../models/Transaction.js";
import { parse } from "../lib/validate.js";
import { listPaymentsSchema } from "../services/schemas/payments.js";
import { listTransactionsSchema } from "../services/schemas/transactions.js";
import {
  accessLevel,
  canManageTransactions,
  notPermittedToChange,
  notPermitted,
  ownPaymentFilter,
  ownTransactionFilter,
  ownsTransaction,
} from "./access.js";
import { weatherAnswer, priceAnswer } from "../intel/answers.js";

const OBJECT_ID_PATTERN = "^[a-fA-F0-9]{24}$";
const TXN_ID_DESCRIPTION =
  "The transaction's reference as the user sees it, e.g. TXN-00029 (a 24-char database id also works).";

// Same populate shape as services/transactions.js so scoped and unscoped
// results look identical to the model.
const TXN_POPULATE = [
  { path: "fromMarket", select: "name district" },
  { path: "toMarket", select: "name district" },
  { path: "buyerUser", select: "name role location" },
  { path: "sellerUser", select: "name role location" },
  { path: "createdBy", select: "name role" },
];

export async function scopedPayments(input, ctx) {
  const level = accessLevel(ctx.user, "payments");
  if (level === "none") throw notPermitted("payments");
  const params = { status: input.status, method: input.method, limit: input.limit ?? 10 };
  if (level === "all") return getPayments(params, ctx.actor);

  const { status, method, limit } = parse(listPaymentsSchema, params, "payment filter");
  const filter = await ownPaymentFilter(ctx.user._id);
  if (status) filter.status = status;
  if (method) filter.method = method;
  return Payment.find(filter)
    .populate("transaction", "transactionId commodity quantity totalAmount")
    .sort({ date: -1 })
    .limit(limit);
}

async function scopedTransactions(input, ctx) {
  const level = accessLevel(ctx.user, "transactions");
  if (level === "none") throw notPermitted("transactions");
  const params = {
    commodity: input.commodity,
    status: input.status,
    type: input.type,
    limit: input.limit ?? 10,
  };
  if (level === "all") return getTransactions(params, ctx.actor);

  const { commodity, status, type, limit } = parse(
    listTransactionsSchema,
    params,
    "transaction filter",
  );
  const filter = ownTransactionFilter(ctx.user._id);
  if (commodity) filter.commodity = commodity;
  if (status) filter.status = status;
  if (type) filter.type = type;
  return Transaction.find(filter).populate(TXN_POPULATE).sort({ date: -1 }).limit(limit);
}

const TXN_REFERENCE = /^TXN-\d+$/i;

function transactionNotFound() {
  const err = new Error("Transaction not found");
  err.code = "not_found";
  return err;
}

/**
 * Load a transaction by its TXN-… reference or database id, and confirm
 * the sender may see it. People only ever see references, so the model
 * passes those; ids still work for callers that have one.
 */
export async function permittedTransaction(ref, ctx) {
  const level = accessLevel(ctx.user, "transactions");
  if (level === "none") throw notPermitted("transactions");
  let id = String(ref ?? "").trim();
  if (TXN_REFERENCE.test(id)) {
    const found = await Transaction.findOne({ transactionId: id.toUpperCase() }).select("_id").lean();
    if (!found) throw transactionNotFound();
    id = found._id.toString();
  }
  const txn = await getTransactionById({ id }, ctx.actor);
  if (level === "own" && !ownsTransaction(txn, ctx.user._id)) {
    // Same answer as a missing id, so other users' ids can't be probed.
    throw transactionNotFound();
  }
  return txn;
}

// Tools that change records. Hidden from, and refused to, senders who are
// read-only on WhatsApp (see canManageTransactions in access.js).
const WRITE_TOOLS = new Set(["create_transaction", "update_transaction"]);

function requireWriteAccess(ctx) {
  if (!canManageTransactions(ctx.user)) throw notPermittedToChange();
}

function requireUser(ctx, action) {
  if (!ctx.user) {
    const err = new Error(
      `Sender is not registered. ${action} requires a registered user.`,
    );
    err.code = "not_registered";
    throw err;
  }
  return ctx.user;
}

const TOOLS = [
  {
    definition: {
      name: "list_latest_prices",
      description:
        "Latest recorded price per market for a commodity. Use this for 'what's the price of X' or 'price of X today'. If commodity is omitted, returns latest prices across all commodities (one row per market).",
      input_schema: {
        type: "object",
        properties: {
          commodity: {
            type: "string",
            description: "Commodity name, e.g. 'maize', 'beans', 'coffee'.",
          },
          market_id: {
            type: "string",
            pattern: OBJECT_ID_PATTERN,
            description: "Optional market ObjectId to filter to one market.",
          },
        },
      },
    },
    handler: (input, ctx) =>
      getLatestPrices(
        { commodity: input.commodity, marketId: input.market_id },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "get_price_history",
      description:
        "Daily aggregated price history (avg/min/max) for a commodity over the last N days. Use for trends like 'how has maize moved this month'.",
      input_schema: {
        type: "object",
        properties: {
          commodity: { type: "string" },
          days: {
            type: "integer",
            minimum: 1,
            maximum: 365,
            description: "Lookback window in days. Defaults to 30.",
          },
          market_id: {
            type: "string",
            pattern: OBJECT_ID_PATTERN,
          },
        },
        required: ["commodity"],
      },
    },
    handler: (input, ctx) =>
      getPriceHistory(
        {
          commodity: input.commodity,
          days: input.days ?? 30,
          marketId: input.market_id,
        },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "compare_prices",
      description:
        "Latest price for a commodity across all markets in the last 7 days, sorted cheapest first. Use for 'where can I buy X cheapest'.",
      input_schema: {
        type: "object",
        properties: { commodity: { type: "string" } },
        required: ["commodity"],
      },
    },
    handler: (input, ctx) =>
      comparePrices({ commodity: input.commodity }, ctx.actor),
  },

  {
    definition: {
      name: "get_transport_estimate",
      description:
        "Distance, travel time, and estimated cost (UGX) of moving goods between two markets. Both ids are 24-char Mongo ObjectIds.",
      input_schema: {
        type: "object",
        properties: {
          from_market_id: { type: "string", pattern: OBJECT_ID_PATTERN },
          to_market_id: { type: "string", pattern: OBJECT_ID_PATTERN },
        },
        required: ["from_market_id", "to_market_id"],
      },
    },
    handler: (input, ctx) =>
      getTransportPrice(
        { fromId: input.from_market_id, toId: input.to_market_id },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "list_markets",
      description:
        "List markets, optionally filtered by name, region, district, or market type. Use `name` to search by market name (e.g. 'Nakasero'). Region accepts plain region names like 'Central' or 'Central Uganda'.",
      input_schema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "Partial or full market name to search for, e.g. 'Nakasero'.",
          },
          region: { type: "string" },
          district: { type: "string" },
          market_type: {
            type: "string",
            enum: ["wholesale", "retail", "collection"],
          },
        },
      },
    },
    handler: (input, ctx) =>
      getMarkets(
        {
          name: input.name,
          region: input.region,
          district: input.district,
          marketType: input.market_type,
        },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "list_nearby_markets",
      description:
        "Up to 10 markets within a radius of a GPS coordinate. Use for 'markets near me' when the user supplies coordinates.",
      input_schema: {
        type: "object",
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90 },
          lng: { type: "number", minimum: -180, maximum: 180 },
          max_distance_meters: {
            type: "number",
            minimum: 100,
            maximum: 500000,
            description: "Search radius in metres. Defaults to 50000 (50 km).",
          },
        },
        required: ["lat", "lng"],
      },
    },
    handler: (input, ctx) =>
      getNearbyMarkets(
        {
          lat: input.lat,
          lng: input.lng,
          maxDistance: input.max_distance_meters ?? 50000,
        },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "get_market",
      description: "Fetch one market document by ObjectId.",
      input_schema: {
        type: "object",
        properties: {
          market_id: { type: "string", pattern: OBJECT_ID_PATTERN },
        },
        required: ["market_id"],
      },
    },
    handler: (input, ctx) =>
      getMarketById({ id: input.market_id }, ctx.actor),
  },

  {
    definition: {
      name: "list_payments",
      description:
        "List payment records the sender is allowed to see (their own, unless they are admin/authorised staff), optionally filtered by status or method. Use for 'pending payments' or 'paid via mobile money'.",
      input_schema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["pending", "completed", "failed", "refunded"],
          },
          method: {
            type: "string",
            enum: ["mobile_money", "bank_transfer", "cash", "cheque"],
          },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
    handler: (input, ctx) => scopedPayments(input, ctx),
  },

  {
    definition: {
      name: "list_transactions",
      description:
        "List transactions (orders) the sender is allowed to see (their own, unless they are admin/authorised staff), optionally filtered by commodity, status, or buy/sell type.",
      input_schema: {
        type: "object",
        properties: {
          commodity: { type: "string" },
          status: {
            type: "string",
            enum: [
              "pending",
              "confirmed",
              "in_transit",
              "delivered",
              "cancelled",
            ],
          },
          type: { type: "string", enum: ["buy", "sell"] },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
    handler: (input, ctx) => scopedTransactions(input, ctx),
  },

  {
    definition: {
      name: "get_transaction",
      description:
        "Fetch one transaction (order) by its reference, e.g. TXN-00029. Use when the user names a specific order.",
      input_schema: {
        type: "object",
        properties: {
          transaction_id: { type: "string", description: TXN_ID_DESCRIPTION },
        },
        required: ["transaction_id"],
      },
    },
    handler: (input, ctx) => permittedTransaction(input.transaction_id, ctx),
  },

  {
    definition: {
      name: "update_transaction",
      description:
        "Update a transaction's status or notes. Destructive — confirm with the user first.",
      input_schema: {
        type: "object",
        properties: {
          transaction_id: { type: "string", description: TXN_ID_DESCRIPTION },
          status: {
            type: "string",
            enum: [
              "pending",
              "confirmed",
              "in_transit",
              "delivered",
              "cancelled",
            ],
          },
          notes: { type: "string", maxLength: 2000 },
        },
        required: ["transaction_id"],
      },
    },
    handler: async (input, ctx) => {
      requireUser(ctx, "update_transaction");
      requireWriteAccess(ctx);
      const { transaction_id, ...rest } = input;
      const txn = await permittedTransaction(transaction_id, ctx);
      return updateTransaction({ id: txn._id.toString(), ...rest }, ctx.actor);
    },
  },

  {
    definition: {
      name: "create_transaction",
      description:
        "Create a new buy or sell transaction. Destructive — gather all required fields and read them back to the user for confirmation BEFORE calling this tool.",
      input_schema: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["buy", "sell"] },
          commodity: { type: "string" },
          quantity: { type: "number", exclusiveMinimum: 0 },
          unit_price: { type: "number", exclusiveMinimum: 0 },
          currency: { type: "string", description: "Defaults to UGX." },
          from_market_id: { type: "string", pattern: OBJECT_ID_PATTERN },
          to_market_id: { type: "string", pattern: OBJECT_ID_PATTERN },
          buyer: { type: "string" },
          seller: { type: "string" },
          notes: { type: "string", maxLength: 2000 },
          payment_method: {
            type: "string",
            enum: ["mobile_money", "bank_transfer", "cash", "cheque"],
          },
        },
        required: ["type", "commodity", "quantity", "unit_price"],
      },
    },
    handler: async (input, ctx) => {
      requireUser(ctx, "create_transaction");
      requireWriteAccess(ctx);
      return createTransaction(
        {
          type: input.type,
          commodity: input.commodity,
          quantity: input.quantity,
          unitPrice: input.unit_price,
          currency: input.currency ?? "UGX",
          fromMarket: input.from_market_id,
          toMarket: input.to_market_id,
          buyer: input.buyer,
          seller: input.seller,
          notes: input.notes,
          paymentMethod: input.payment_method,
        },
        ctx.actor,
      );
    },
  },

  {
    definition: {
      name: "list_sourcing",
      description:
        "What Agribridge is sourcing (buying) right now: open buy orders totalled per commodity, largest first. Use for 'what are you buying', 'what do you need', 'STOCK'. Quantities only — no prices or names.",
      input_schema: { type: "object", properties: {} },
    },
    handler: (_input, ctx) => getSourcingDemand({}, ctx.actor),
  },

  {
    definition: {
      name: "list_statements",
      description:
        "List the most recent financial statements (account summaries). Default limit 5.",
      input_schema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 60 },
        },
      },
    },
    handler: (input, ctx) => {
      if (accessLevel(ctx.user, "statements") === "none") {
        throw notPermitted("company statements");
      }
      return getStatements({ limit: input.limit ?? 5 }, ctx.actor);
    },
  },

  {
    definition: {
      name: "list_reports",
      description:
        "List market reports (price trends, trade volume, market activity, regional summaries).",
      input_schema: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: [
              "price_trend",
              "trade_volume",
              "market_activity",
              "regional_summary",
            ],
          },
          region: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
    handler: (input, ctx) =>
      getReports(
        {
          type: input.type,
          region: input.region,
          limit: input.limit ?? 10,
        },
        ctx.actor,
      ),
  },

  {
    definition: {
      name: "list_insights",
      description:
        "List short market insight cards used on the dashboard. Useful for 'what's happening in the market'.",
      input_schema: { type: "object", properties: {} },
    },
    handler: (_input, ctx) => getInsights({}, ctx.actor),
  },
  {
    definition: {
      name: "get_weather_forecast",
      description:
        "7-day rain and temperature forecast for a place in Uganda (rain mm, chance of rain, min/max temp). " +
        "Omit place to use the farmer's own location. Result includes asOf and source. If it returns " +
        "place_unknown, ask the user which place they mean.",
      input_schema: {
        type: "object",
        properties: { place: { type: "string", description: "Village, town or district, e.g. Luwero." } },
      },
    },
    handler: (input, ctx) => weatherAnswer({ place: input.place, user: ctx.user }),
  },

  {
    definition: {
      name: "get_stored_prices",
      description:
        "Latest stored price for a crop OR a farm input (fertilizer, pesticide, seed) near a place, e.g. maize, " +
        "beans, DAP, urea. Reads gathered data, never live. Result includes asOf and source, and marks " +
        "coordinator reports. If it returns not_available, the request is recorded for the next update.",
      input_schema: {
        type: "object",
        properties: {
          item: { type: "string", description: "Crop or input name, e.g. maize, DAP." },
          place: { type: "string", description: "Village, town or district. Defaults to the farmer's location." },
        },
        required: ["item"],
      },
    },
    handler: (input, ctx) => priceAnswer({ item: input.item, place: input.place, user: ctx.user }),
  },
];

export const toolDefinitions = TOOLS.map((t) => t.definition);

// Gemini uses uppercase type names and a subset of JSON Schema fields.
const GEMINI_TYPE = {
  string: "STRING",
  integer: "INTEGER",
  number: "NUMBER",
  boolean: "BOOLEAN",
  array: "ARRAY",
  object: "OBJECT",
};

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== "object") return undefined;
  const out = {};
  if (schema.type) out.type = GEMINI_TYPE[schema.type] ?? schema.type.toUpperCase();
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = schema.enum;
  if (schema.required?.length) out.required = schema.required;
  if (schema.items) out.items = toGeminiSchema(schema.items);
  if (schema.properties) {
    const entries = Object.entries(schema.properties);
    if (entries.length > 0) {
      out.properties = Object.fromEntries(
        entries.map(([k, v]) => [k, toGeminiSchema(v)]),
      );
    }
  }
  return out;
}

// Single Tool object expected by the Gemini SDK (one functionDeclarations array).
export const geminiToolDeclarations = [
  {
    functionDeclarations: TOOLS.map((t) => {
      const decl = { name: t.definition.name, description: t.definition.description };
      const params = toGeminiSchema(t.definition.input_schema);
      // Only attach parameters when there are actual properties to describe.
      if (params?.properties || params?.required) decl.parameters = params;
      return decl;
    }),
  },
];

// OpenAI / OpenRouter format: JSON Schema passes through as-is since
// `input_schema` is already a valid JSON Schema for parameters.
export const openaiToolDeclarations = TOOLS.map((t) => ({
  type: "function",
  function: {
    name: t.definition.name,
    description: t.definition.description,
    parameters: t.definition.input_schema,
  },
}));

/** OpenAI-format tools this sender may use: no write tools for read-only senders. */
export function openaiToolDeclarationsFor(user) {
  if (canManageTransactions(user)) return openaiToolDeclarations;
  return openaiToolDeclarations.filter((t) => !WRITE_TOOLS.has(t.function.name));
}

const handlerMap = Object.fromEntries(
  TOOLS.map((t) => [t.definition.name, t.handler]),
);

export async function executeTool(name, input, ctx) {
  const handler = handlerMap[name];
  if (!handler) {
    const err = new Error(`Unknown tool: ${name}`);
    err.code = "unknown_tool";
    throw err;
  }
  return handler(input ?? {}, ctx);
}