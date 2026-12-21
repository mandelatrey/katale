// The supported WhatsApp commands are deliberately finite. Classification may
// be probabilistic, but routing and data extraction are always deterministic.
// routerHandles: the keyword router has a fixed reply for it, so a confident
// decision can skip the AI agent (see simpleIntent in parse.js).
export const INTENT_REGISTRY = {
  help: { risk: "system", minConfidence: 0.7 },
  opt_in: { risk: "system", minConfidence: 1 },
  opt_out: { risk: "system", minConfidence: 1 },
  less_notifications: { risk: "system", minConfidence: 1 },
  intel_weekly_on: { risk: "system", minConfidence: 1 },
  more_info: { risk: "system", minConfidence: 1 },
  list_stock: { risk: "read", minConfidence: 1 },
  price_check: { risk: "read", minConfidence: 0.6, required: ["commodity"], routerHandles: true },
  nearby_markets: { risk: "read", minConfidence: 0.65, routerHandles: true },
  list_pending_payments: { risk: "read", minConfidence: 0.75, routerHandles: true },
  latest_statement: { risk: "read", minConfidence: 0.7, routerHandles: true },
  create_transaction: { risk: "write", minConfidence: 0.9 },
  report_price: { risk: "write", minConfidence: 0.9 },
  cancel_transaction: { risk: "write", minConfidence: 0.95, required: ["ref"], routerHandles: true },
};

export const CLASSIFIABLE_INTENTS = Object.keys(INTENT_REGISTRY).filter(
  (key) => INTENT_REGISTRY[key].risk !== "system",
);
