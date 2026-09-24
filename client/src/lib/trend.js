// Turns a list of records into a 7-day sparkline series and a real week-over-week %,
// so the cards stop showing hardcoded trend numbers.
//
//   const vol = weekOverWeek(transactions, { value: t => t.quantity });
//   vol.series  -> [d-6 ... today]   vol.delta -> 5.3 (or null if last week was empty)

const DAY = 86_400_000;

export function weekOverWeek(items, { dateKey = 'date', value = () => 1, where = () => true, days = 7, now = new Date() } = {}) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const end = today.getTime() + DAY; // exclusive upper bound (end of today)
  const buckets = new Array(days * 2).fill(0);

  for (const item of items) {
    if (!where(item)) continue;
    const t = new Date(item[dateKey]).getTime();
    if (Number.isNaN(t) || t >= end) continue;
    const daysAgo = Math.floor((end - 1 - t) / DAY);
    if (daysAgo >= days * 2) continue;
    buckets[days * 2 - 1 - daysAgo] += Number(value(item)) || 0;
  }

  const previous = buckets.slice(0, days).reduce((a, b) => a + b, 0);
  const current = buckets.slice(days).reduce((a, b) => a + b, 0);
  const delta = previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;

  return { series: buckets.slice(days), current, previous, delta };
}
