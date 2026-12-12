
/*
 * Summary figure: label, figure, change against last week, optional sparkline.
 * One card per grid may be the `lead`: the figure that decides what to do next.
 * It gets more width and the ledger double rule.
 *
 *   <StatGrid hasLead>
 *     <StatCard lead label="Total value" prefix="UGX" value={7395200} delta={12.4} series={[...]} />
 *   </StatGrid>
 */

export function StatGrid({ children, hasLead = false }) {
  return <div className={`stat-grid${hasLead ? ' has-lead' : ''}`}>{children}</div>;
}

const nf = new Intl.NumberFormat('en-UG');
const cf = new Intl.NumberFormat('en-UG', { notation: 'compact', maximumFractionDigits: 1 });

export default function StatCard({
  label,            // string or node (your <Tooltip> wrapper works here)
  icon,             // optional node, rendered muted in the header
  value,            // number or preformatted string
  prefix,           // small text before the figure, e.g. "UGX"
  suffix,           // small text after the figure, e.g. "kg" or "%"
  compact = 'auto', // true | false | 'auto' (compacts figures of a million or more)
  delta,            // % change vs previous period; null/undefined hides it
  deltaLabel = 'vs last week',
  invert = false,   // true when "up" is bad (pending, failed, expenses)
  series,           // optional array of numbers for the sparkline
  note,             // fallback line when there is no delta, e.g. "Awaiting confirmation"
  loading = false,
  lead = false,     // the one figure that matters most on this screen
}) {
  const isNum = typeof value === 'number';
  const useCompact = compact === 'auto' ? isNum && Math.abs(value) >= 1e6 : compact;
  const shown = isNum ? (useCompact ? cf.format(value) : nf.format(Math.round(value))) : value;
  const full = isNum ? [prefix, nf.format(Math.round(value)), suffix].filter(Boolean).join(' ') : undefined;
  const hasDelta = typeof delta === 'number' && Number.isFinite(delta);
  const up = hasDelta && delta > 0;
  const flat = hasDelta && delta === 0;
  const tone = !hasDelta || flat ? 'neutral' : (up !== invert ? 'good' : 'bad');

  return (
    <article className={`stat-card${lead ? ' is-lead' : ''}`}>
      <header className="stat-card-head">
        <h3 className="stat-card-label">{label}</h3>
        {icon && <span className="stat-card-icon" aria-hidden="true">{icon}</span>}
      </header>

      <div className="stat-card-body">
        <div className="stat-card-main">
          {loading ? (
            <>
              <div className="dash-skeleton" style={{ width: '70%', height: 28, borderRadius: 6 }} aria-hidden="true" />
              <div className="dash-skeleton" style={{ width: '50%', height: 12, borderRadius: 4, marginTop: 12 }} aria-hidden="true" />
              <span className="sr-only">Loading</span>
            </>
          ) : (
            <>
              <div className="stat-card-value" title={full}>
                {prefix && <span className="stat-card-affix is-prefix">{prefix}</span>}
                <span className={lead ? 'ledger-total' : undefined}>{shown}</span>
                {suffix && <span className="stat-card-affix">{suffix}</span>}
              </div>
              <div className="stat-card-meta">
                {hasDelta ? (
                  <>
                    <span className={`stat-card-delta is-${tone}`}>
                      {up ? '+' : ''}{delta.toFixed(Math.abs(delta) < 10 ? 1 : 0)}%
                    </span>
                    <span>{deltaLabel}</span>
                  </>
                ) : note ? (
                  <span>{note}</span>
                ) : null}
              </div>
            </>
          )}
        </div>

        {!loading && series && series.length > 1 && <Sparkline data={series} tone={tone} />}
      </div>
    </article>
  );
}

function Sparkline({ data, tone }) {
  const w = 100, h = 32, pad = 3;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => [
    (i / (data.length - 1)) * w,
    h - pad - ((v - min) / span) * (h - pad * 2),
  ]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const [lx, ly] = pts[pts.length - 1];

  return (
    <svg className={`stat-card-spark is-${tone}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r="2.5" fill="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
