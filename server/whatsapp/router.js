import { parseIntentAsync, extractArgs } from "./intents/parse.js";
import { classifyIntent } from "./intents/classify.js";
import { INTENT_REGISTRY } from "./intents/registry.js";
import { listLatestPrices } from "../services/commodities.js";
import { listMarkets, listNearbyMarkets } from "../services/markets.js";
import { permittedTransaction, scopedPayments } from "../ai/tools.js";
import { accessLevel, canManageTransactions } from "../ai/access.js";
import { listStatements } from "../services/statements.js";
import { listSourcingDemand, updateTransaction } from "../services/transactions.js";
import { recordReport, itemResolves } from "../intel/reports.js";
import { HttpError } from "../lib/errors.js";
import User from "../models/User.js";

const IDLE = { state: "idle", data: {} };

/**
 * @param {{
 *   message: { fromPhoneE164: string, text: string, mediaUrls?: string[] },
 *   user: import("mongoose").Document | null,
 *   session: { state: string, data: any } | null,
 *   actor: { userId: string | null, source: "whatsapp" },
 *   intent?: { kind: string, args?: any }
 * }} ctx
 */
export async function route(ctx) {
  // ctx.intent: already decided upstream (decision model + simpleIntent, or a
  // recognised price report).
  let intent = ctx.intent ?? (await parseIntentAsync(ctx.message.text, ctx.session));
  if (intent.kind === "report_price" && !(await canReportPrice(ctx.user, intent.args))) {
    intent = fallbackIntent(ctx.message.text);
  }

  const { actor, user } = ctx;

  try {
    switch (intent.kind) {
      case "help":
        return { kind: "help", first_name: user?.name?.split(" ")[0] ?? null, nextSession: IDLE };

      case "price_check":
        return await handlePriceCheck(intent.args ?? {}, actor);

      case "choose_price_market":
        return await handleChoosePriceMarket(
          intent.args ?? {},
          ctx.session,
          actor,
        );

      case "nearby_markets":
        return await handleNearbyMarkets(intent.args ?? {}, actor);

      case "list_pending_payments":
        return await handlePendingPayments(user, actor);

      case "latest_statement":
        return await handleLatestStatement(user, actor);

      case "report_price":
        return await handleReportPrice(intent.args, user);

      case "cancel_transaction":
        return await handleCancelTransaction(intent.args ?? {}, user, actor);

      case "create_transaction":
        // Multi-step form not wired yet — tell the user and bail.
        return {
          kind: "not_implemented",
          intent: intent.kind,
          nextSession: IDLE,
        };
      case "abort_session":
        return { kind: "session_aborted", nextSession: IDLE };

      case "opt_out":
        return await handleOptOut(user, actor);

      case "opt_in":
        return await handleOptIn(user, actor);

      case "less_notifications":
        // Weather warnings only: no weekly summary, no price or harvest alerts.
        if (user) {
          await User.updateOne({ _id: user._id }, { $set: { "intelPrefs.weekly": false, "intelPrefs.priceAlerts": false } });
        }
        return { kind: "less_notifications", farmer: user?.role === "farmer", nextSession: IDLE };

      case "intel_weekly_on":
        if (user) await User.updateOne({ _id: user._id }, { $set: { "intelPrefs.weekly": true } });
        return { kind: "intel_weekly_on", nextSession: IDLE };

      case "more_info":
        return { kind: "more_info", nextSession: IDLE };

      case "list_stock":
        return { kind: "sourcing_list", items: await listSourcingDemand({}, actor), nextSession: IDLE };

      case "confirm_yes":
      case "confirm_no":
      case "request_call":
        // These are session-contextual — fall through to unknown for now
        // until the triggering flows (order alerts, stock changes) are wired.
        return { kind: "unknown", nextSession: IDLE };

      case "unknown":
      default:
        return {
          kind: "unknown",
          nextSession: ctx.session ?? IDLE,
        };
    }
  } catch (err) {
    return {
      kind: "error",
      message: err.message || "Something went wrong.",
      nextSession: IDLE,
    };
  }
}

async function handlePriceCheck(args, actor) {
  if (!args.commodity) {
    return {
      kind: "prompt_commodity",
      nextSession: { state: "awaiting_price_commodity", data: {} },
    };
  }

  // No market mentioned → prices across all markets (previous behaviour).
  if (!args.market) {
    const prices = await listLatestPrices({ commodity: args.commodity }, actor);
    return {
      kind: "price_check",
      commodity: args.commodity,
      prices,
      nextSession: IDLE,
    };
  }

  // Resolve the market name against the DB.
  const matches = (await listMarkets({ name: args.market }, actor)) ?? [];

  if (matches.length === 0) {
    // Unknown market: don't dead-end the user — show all-market prices
    // and say we couldn't find the one they named.
    const prices = await listLatestPrices({ commodity: args.commodity }, actor);
    return {
      kind: "price_check",
      commodity: args.commodity,
      marketNotFound: args.market,
      prices,
      nextSession: IDLE,
    };
  }

  if (matches.length > 1) {
    const options = matches.slice(0, 5).map((m) => ({
      id: m._id.toString(),
      name: m.name,
      district: m.district,
    }));
    return {
      kind: "prompt_market_choice",
      query: args.market,
      options,
      nextSession: {
        state: "awaiting_price_market_choice",
        data: { commodity: args.commodity, options },
      },
    };
  }

  const market = matches[0];
  const prices = await listLatestPrices(
    { commodity: args.commodity, marketId: market._id.toString() },
    actor,
  );
  return {
    kind: "price_check",
    commodity: args.commodity,
    market: market.name,
    prices,
    nextSession: IDLE,
  };
}

// The user replied with a number after prompt_market_choice.
async function handleChoosePriceMarket(args, session, actor) {
  const data = session?.data ?? {};
  const options = Array.isArray(data.options) ? data.options : [];
  const pick = options[args.index];

  if (!pick || !data.commodity) {
    if (!options.length || !data.commodity) {
      // Session was lost or malformed — start over cleanly.
      return { kind: "unknown", nextSession: IDLE };
    }
    // Number out of range — re-show the list, keep the session alive.
    return {
      kind: "prompt_market_choice",
      query: data.commodity,
      options,
      invalidChoice: true,
      nextSession: session,
    };
  }

  const prices = await listLatestPrices(
    { commodity: data.commodity, marketId: pick.id },
    actor,
  );
  return {
    kind: "price_check",
    commodity: data.commodity,
    market: pick.name,
    prices,
    nextSession: IDLE,
  };
}

async function handleNearbyMarkets(args, actor) {
  if (args.lat == null || args.lng == null) {
    return {
      kind: "prompt_location",
      nextSession: { state: "awaiting_nearby_location", data: {} },
    };
  }
  const markets = await listNearbyMarkets(
    { lat: args.lat, lng: args.lng, maxDistance: 50000 },
    actor,
  );
  return { kind: "nearby_markets", markets, nextSession: IDLE };
}

// Same access rules as the AI agent's tools (see ai/access.js).
async function handlePendingPayments(user, actor) {
  if (accessLevel(user, "payments") === "none") return notPermitted("payments");
  const payments = await scopedPayments({ status: "pending", limit: 5 }, { user, actor });
  return { kind: "list_pending_payments", payments, nextSession: IDLE };
}

async function handleLatestStatement(user, actor) {
  if (accessLevel(user, "statements") === "none") return notPermitted("statements");
  const [statement] = await listStatements({ limit: 1 }, actor);
  return { kind: "latest_statement", statement: statement ?? null, nextSession: IDLE };
}

function notPermitted(what) {
  return {
    kind: "error",
    message: `Your account doesn't have access to ${what}.`,
    nextSession: IDLE,
  };
}

async function handleOptOut(user, _actor) {
  if (user) {
    await User.findByIdAndUpdate(user._id, { active: false });
  }
  return { kind: "paused", nextSession: IDLE };
}

async function handleOptIn(user, _actor) {
  if (user) {
    await User.findByIdAndUpdate(user._id, { active: true });
  }
  const first_name = user?.name?.split(" ")[0] ?? null;
  return { kind: "resumed", first_name, nextSession: IDLE };
}

async function handleCancelTransaction(args, user, actor) {
  const ref = args.ref;
  if (!ref) {
    return {
      kind: "error",
      message: "Tell me which transaction to cancel, e.g. CANCEL TXN-00029.",
      nextSession: IDLE,
    };
  }
  if (!canManageTransactions(user)) {
    return {
      kind: "error",
      message: "You can view your transactions here, but changes like cancelling go through the Agribridge team.",
      nextSession: IDLE,
    };
  }
  if (accessLevel(user, "transactions") === "none") return notPermitted("transactions");
  // Accepts TXN-… or an id; throws "Transaction not found" for ones the
  // sender isn't linked to.
  const found = await permittedTransaction(ref, { user, actor });
  const txn = await updateTransaction({ id: found._id.toString(), status: "cancelled" }, actor);
  return { kind: "cancel_transaction", transaction: txn, nextSession: IDLE };
}

const PRICE_REPORTERS = ["coordinator", "staff", "admin"];

// Only coordinators and the team file reports, and only for an item we know;
// anything else is an ordinary message that merely looks like a report.
export async function canReportPrice(user, parsed) {
  return PRICE_REPORTERS.includes(user?.role) && !!parsed?.itemText && (await itemResolves(parsed.itemText));
}

// A report-shaped message that isn't a report: a price question if it reads like one.
function fallbackIntent(text) {
  const { intent, confidence, alternatives } = classifyIntent(text);
  const priceConfidence = intent === "price_check" ? confidence : alternatives.find((a) => a.intent === "price_check")?.confidence ?? 0;
  if (priceConfidence < INTENT_REGISTRY.price_check.minConfidence) return { kind: "unknown" };
  return { kind: "price_check", args: extractArgs("price_check", text) };
}

async function handleReportPrice(parsed, user) {
  try {
    const record = await recordReport({ parsed, user });
    return {
      kind: "report_recorded",
      item: record.itemLabel,
      unit: record.payload.unit,
      price: record.payload.price,
      district: record.district,
      nextSession: IDLE,
    };
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 400) throw err;
    return {
      kind: "error",
      message:
        err.message === "Unknown place"
          ? `I couldn't find "${parsed.placeText}". Try the district name, e.g. *Luwero*.`
          : `I don't recognise "${parsed.itemText}". Use the product name, e.g. *DAP* or *maize*.`,
      nextSession: IDLE,
    };
  }
}
