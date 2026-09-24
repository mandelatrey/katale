// Priority = "how soon does someone need to act on this?"
// Settled records (completed, delivered, cancelled) get no priority, so the rows that
// need attention stand out instead of every row carrying a marker.
// If your API ever returns a `priority` field, it wins over these rules.

export const PRIORITY = {
  high:   { label: 'High',   tone: 'red',    bars: 3, rank: 3 },
  medium: { label: 'Medium', tone: 'amber',  bars: 2, rank: 2 },
  low:    { label: 'Low',    tone: 'yellow', bars: 1, rank: 1 },
};

export const priorityRank = level => PRIORITY[level]?.rank ?? null;

const DAY = 86_400_000;
const ageInDays = (d, now) => (now - new Date(d).getTime()) / DAY;

// Tune these to how your team actually works.
export const PRIORITY_RULES = {
  payment:     { staleDays: 3, largeAmount: 5_000_000 },
  transaction: { staleDays: 3, largeAmount: 10_000_000, transitDays: 5 },
};

export function paymentPriority(p, now = Date.now()) {
  if (p.priority) return p.priority;
  const { staleDays, largeAmount } = PRIORITY_RULES.payment;
  switch (p.status) {
    case 'failed':   return 'high';                      // money didn't arrive — chase it
    case 'pending':  return ageInDays(p.date, now) > staleDays || p.amount >= largeAmount ? 'high' : 'medium';
    case 'refunded': return 'low';                       // reconcile when convenient
    default:         return null;                        // completed
  }
}

export function transactionPriority(t, now = Date.now()) {
  if (t.priority) return t.priority;
  const { staleDays, largeAmount, transitDays } = PRIORITY_RULES.transaction;
  const age = ageInDays(t.date, now);
  switch (t.status) {
    case 'pending':    return age > staleDays || t.totalAmount >= largeAmount ? 'high' : 'medium';
    case 'in_transit': return age > transitDays ? 'high' : 'low';
    case 'confirmed':  return age > staleDays ? 'medium' : 'low';
    default:           return null;                      // delivered, cancelled
  }
}
