// Tool result → compact, human-readable data for the model.
//
// Raw tool results are Mongoose documents and aggregation rows: ObjectIds,
// __v, nested populated users, ISO timestamps, enum values like
// "bank_transfer" and bare numbers. Sent as-is they cost tokens and the
// model copies those raw shapes into its reply. Each presenter here keeps
// only what a WhatsApp answer needs, already formatted the way the reply
// should show it ("UGX 5,896,800", "bank transfer", "3 Dec 2026"), so the
// model can quote values instead of reformatting them.
//
// The keyword router's formatter uses the same helpers, so both paths
// show numbers and dates in one shape.

const TIME_ZONE = "Africa/Kampala";

// ── Shared value formatters ─────────────────────────────────────────────────

/** "UGX 5,896,800". Missing or non-numeric amounts become "UGX —". */
export function fmtMoney(amount, currency = "UGX") {
  if (amount == null || amount === "" || Number.isNaN(Number(amount))) return `${currency || "UGX"} —`;
  return `${currency || "UGX"} ${Math.round(Number(amount)).toLocaleString("en-US")}`;
}

/** "1,200" with up to two decimals. */
export function fmtNumber(n) {
  if (n == null || Number.isNaN(Number(n))) return null;
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** "1,200 kg". Transactions store quantities in kg. */
export function fmtQuantity(qty, unit = "kg") {
  const n = fmtNumber(qty);
  return n == null ? null : `${n} ${unit}`;
}

/** "3 Dec 2026" in Kampala time. */
export function fmtDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TIME_ZONE,
  });
}

/** "bank_transfer" → "bank transfer". */
export function humanize(value) {
  if (value == null || value === "") return null;
  return String(value).replace(/_/g, " ");
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function plain(doc) {
  if (doc == null) return doc;
  if (typeof doc.toObject === "function") return doc.toObject({ virtuals: true });
  return doc;
}

function idOf(value) {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (value._id) return String(value._id);
  return String(value);
}

function nameOf(value) {
  if (value && typeof value === "object" && value.name) return value.name;
  return null;
}

function placeOf(market) {
  if (!market || typeof market !== "object") return null;
  return market.district ? `${market.name}, ${market.district}` : market.name ?? null;
}

/** Drop null/undefined/empty-string keys so the model sees only real values. */
function clean(obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && v.length === 0)),
  );
}

function list(rows, present, emptyNote) {
  const items = (rows ?? []).map((r) => present(plain(r))).map(clean);
  return items.length ? { count: items.length, items } : { count: 0, items: [], note: emptyNote };
}

// ── Presenters per record type ──────────────────────────────────────────────

export function presentPayment(p) {
  const txn = p.transaction && typeof p.transaction === "object" ? p.transaction : null;
  return {
    reference: txn?.transactionId ?? p.paymentId,
    payment_id: p.paymentId,
    amount: fmtMoney(p.amount, p.currency),
    status: humanize(p.status),
    method: humanize(p.method),
    provider: p.provider,
    paid_by: p.paidBy ?? nameOf(p.paidByUser),
    paid_to: p.paidTo ?? nameOf(p.paidToUser),
    commodity: txn?.commodity,
    quantity: txn ? fmtQuantity(txn.quantity) : null,
    date: fmtDate(p.date),
  };
}

export function presentTransaction(t) {
  return {
    // The id is only for follow-up tool calls (get/update_transaction);
    // replies should use the TXN reference.
    id: idOf(t._id),
    reference: t.transactionId,
    type: t.type,
    commodity: t.commodity,
    quantity: fmtQuantity(t.quantity),
    unit_price: t.unitPrice != null ? `${fmtMoney(t.unitPrice, t.currency)}/kg` : null,
    total: fmtMoney(t.totalAmount, t.currency),
    status: humanize(t.status),
    from_market: placeOf(t.fromMarket),
    to_market: placeOf(t.toMarket),
    buyer: t.buyer ?? nameOf(t.buyerUser),
    seller: t.seller ?? nameOf(t.sellerUser),
    notes: t.notes,
    date: fmtDate(t.date),
  };
}

export function presentPrice(p) {
  const market = p.marketInfo ?? (typeof p.market === "object" ? p.market : null);
  return {
    commodity: p.commodity,
    market: market?.name,
    district: market?.district,
    market_id: idOf(market?._id ?? p.market),
    price: `${fmtMoney(p.price, p.currency)}/${p.unit ?? "kg"}`,
    price_type: p.priceType,
    quality: p.quality,
    recorded: fmtDate(p.recordedAt),
  };
}

export function presentMarket(m) {
  return {
    id: idOf(m._id),
    name: m.name,
    district: m.district,
    region: m.region,
    type: m.marketType,
    operating_days: m.operatingDays,
    specialties: m.specialties,
  };
}

export function presentStatement(s) {
  return {
    reference: s.statementId,
    period: s.period ?? (s.month ? fmtPeriod(s.year, s.month) : s.year != null ? String(s.year) : null),
    opening_balance: fmtMoney(s.openingBalance, s.currency),
    income: fmtMoney(s.totalIncome, s.currency),
    expenses: fmtMoney(s.totalExpenses, s.currency),
    closing_balance: fmtMoney(s.closingBalance, s.currency),
    status: s.status,
  };
}

function fmtPeriod(year, month) {
  return new Date(Date.UTC(year, month - 1, 15)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const PRESENTERS = {
  list_payments: (r) => list(r, presentPayment, "No payments match."),
  list_transactions: (r) => list(r, presentTransaction, "No transactions match."),
  get_transaction: (r) => clean(presentTransaction(plain(r))),
  update_transaction: (r) => clean(presentTransaction(plain(r))),
  create_transaction: (r) => clean(presentTransaction(plain(r))),

  list_latest_prices: (r) => list(r, presentPrice, "No prices recorded for that."),
  compare_prices: (r) =>
    list(
      r,
      (p) => ({
        market: p.market,
        district: p.district,
        region: p.region,
        price: `${fmtMoney(p.price, p.currency)}/${p.unit ?? "kg"}`,
      }),
      "No prices recorded for that in the last 7 days.",
    ),
  get_price_history: (r) =>
    list(
      r,
      (d) => ({
        date: fmtDate(d._id),
        average: fmtMoney(d.avgPrice),
        low: fmtMoney(d.minPrice),
        high: fmtMoney(d.maxPrice),
        records: d.count,
      }),
      "No price history in that window.",
    ),
  get_transport_estimate: (r) => {
    const e = r ?? {};
    return clean({
      from: placeOf(e.from),
      to: placeOf(e.to),
      distance: e.distance != null ? `${fmtNumber(e.distance)} km` : null,
      travel_time: e.travelTime != null ? `about ${e.travelTime} h` : null,
      estimated_cost: e.estimatedCost != null ? fmtMoney(e.estimatedCost) : null,
    });
  },

  list_markets: (r) => list(r, presentMarket, "No markets match."),
  list_nearby_markets: (r) => list(r, presentMarket, "No markets found in that radius."),
  get_market: (r) => clean(presentMarket(plain(r))),

  list_sourcing: (r) =>
    list(
      r,
      (x) => ({ commodity: x.label ?? x.commodity, quantity_wanted: fmtQuantity(x.quantity), open_orders: x.orders }),
      "Nothing is being sourced right now.",
    ),
  list_statements: (r) => list(r, presentStatement, "No statements yet."),
  list_reports: (r) =>
    list(
      r,
      (x) => ({
        title: x.title,
        type: humanize(x.type),
        period: x.period,
        region: x.region,
        commodity: x.commodity,
        summary: x.summary,
      }),
      "No reports match.",
    ),
  list_insights: (r) =>
    list(r, (x) => ({ title: x.title, price: x.price, summary: x.summary, source: x.source }), "No insights yet."),
};

/**
 * Shape a tool's raw result for the model. Unknown tools pass through
 * (minus Mongo internals) so a newly added tool still works.
 */
export function presentToolResult(name, raw) {
  const present = PRESENTERS[name];
  if (present) return present(raw);
  return stripInternals(raw);
}

function stripInternals(value) {
  const v = plain(value);
  if (Array.isArray(v)) return v.map(stripInternals);
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if (v._bsontype === "ObjectId" || v._bsontype === "ObjectID") return String(v);
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === "__v") continue;
      out[k === "_id" ? "id" : k] = stripInternals(val);
    }
    return out;
  }
  return v;
}
