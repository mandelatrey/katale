import { useState, useEffect, useCallback, useRef } from 'react';
import { Check } from './Icons';
import * as intelApi from '../api/intel.js';
import { apiErrorMessage } from './FarmerNetworkMembers.jsx';

// Weather and price intel for one farmer network, read from the stored feed.
// Staff see a Confirm button on coordinator-reported prices; coordinators see
// the "Reported" tag only.

const DAY_MS = 24 * 60 * 60 * 1000;
// Mirrors VALIDITY_MS in server/intel/config.js (weather 24 h, crop prices
// 14 d, input prices 45 d). Data older than twice its window is stale. Price
// rows use the server's per-record `fresh` flag (which applies the per-kind
// window); the footer covers the whole prices job, so it uses the shortest
// price window (crops).
const VALIDITY_MS = { weather: DAY_MS, crop_price: 14 * DAY_MS, input_price: 45 * DAY_MS };
const TZ = 'Africa/Kampala';

const num = (n) => Math.round(n).toLocaleString('en-US');

function fmtDay(dateStr) {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  return {
    weekday: d.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' }),
    date: d.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }),
  };
}

function fmtDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' });
}

function fmtDateTime(value) {
  const d = new Date(value);
  const date = d.toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${date} ${time}`;
}

function inviteSummary({ sent = 0, skipped = 0, failed = 0 }) {
  return `Sent ${num(sent)} · skipped ${num(skipped)}${failed > 0 ? ` · failed ${num(failed)}` : ''}`;
}

const titleStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-subtle)', marginBottom: 6 };
const thStyle = { textAlign: 'left', fontWeight: 600, fontSize: 11, color: 'var(--text-subtle)', padding: '4px 10px 4px 0', whiteSpace: 'nowrap' };
const tdStyle = { padding: '6px 10px 6px 0', borderTop: '1px solid var(--line-soft)', verticalAlign: 'top' };
const buttonStyle = {
  height: 28, padding: '0 10px', borderRadius: 6, fontSize: 12, fontWeight: 600,
  border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
};

function WeatherStrip({ weather }) {
  const flagged = new Set(weather.flaggedDates ?? []);
  return (
    <div>
      <div style={titleStyle}>Next 7 days</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 3 }}>
        {weather.days.slice(0, 7).map((d) => {
          const hot = flagged.has(d.date);
          const { weekday, date } = fmtDay(d.date);
          return (
            <div
              key={d.date}
              style={{
                padding: '6px 2px', borderRadius: 6, textAlign: 'center', fontSize: 12, minWidth: 0,
                border: `1px solid ${hot ? 'var(--accent)' : 'var(--line-soft)'}`,
                background: hot ? 'var(--accent-tint)' : 'var(--surface)',
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{weekday}</div>
              <div style={{ fontSize: 11, color: 'var(--text-subtle)' }}>{date}</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, whiteSpace: 'nowrap', fontSize: 11, color: hot ? 'var(--accent-ink)' : 'var(--text)', marginTop: 4 }}>
                {d.rainMm == null ? '—' : `${num(d.rainMm)} mm`}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                {d.tMax == null ? '—' : `${num(d.tMax)}°`}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-subtle)', marginTop: 4 }}>
        Rain and max temperature · {weather.source} · {fmtDateTime(weather.asOf)}
      </div>
      {weather.flags.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 12, color: 'var(--accent-ink)' }}>
          {weather.flags.map((f) => <div key={f}>{f}</div>)}
        </div>
      )}
    </div>
  );
}

// A rise is good news for a crop price and bad news for an input price.
function Change({ pct, kind }) {
  if (pct == null) return <span style={{ color: 'var(--text-subtle)' }}>—</span>;
  if (pct === 0) return <span style={{ color: 'var(--text-muted)' }}>0%</span>;
  const up = pct > 0;
  return (
    <span style={{ color: (up === (kind !== 'input')) ? 'var(--accent)' : 'var(--danger)', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>
      {up ? '▲' : '▼'} {Math.abs(pct)}%
    </span>
  );
}

function PricesTable({ prices, canConfirm, confirming, onConfirm }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={titleStyle}>Prices</div>
      <div style={{ overflowX: 'auto', width: 0, minWidth: '100%' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr>
              <th style={thStyle}>Item</th>
              <th style={{ ...thStyle, textAlign: 'right' }}>Price</th>
              <th style={thStyle}>Change</th>
              <th style={thStyle}>Market · source · date</th>
            </tr>
          </thead>
          <tbody>
            {prices.map((p) => (
              <tr key={`${p.kind}-${p.item}`}>
                <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--text)' }}>{p.label}</td>
                <td style={{ ...tdStyle, textAlign: 'right', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>
                  {num(p.price)}
                  <div style={{ color: 'var(--text-subtle)', fontSize: 11 }}>{p.currency}/{p.unit}</div>
                </td>
                <td style={tdStyle}><Change pct={p.changePct} kind={p.kind} /></td>
                <td style={{ ...tdStyle, color: p.fresh ? 'var(--text-muted)' : 'var(--danger)' }}>
                  <div style={{ color: 'var(--text)' }}>{p.market || 'National'}</div>
                  {p.reported ? (
                    <>
                      <span style={{
                        fontSize: 11, fontWeight: 600, padding: '1px 6px', borderRadius: 4, marginRight: 6,
                        background: p.corroborated ? 'var(--accent-tint)' : 'var(--notice-tint)',
                        color: p.corroborated ? 'var(--accent-ink)' : 'var(--notice)',
                      }}>
                        {p.corroborated ? 'Reported · confirmed' : 'Reported'}
                      </span>
                      {fmtDate(p.asOf)}
                      {canConfirm && !p.corroborated && (
                        <button
                          type="button"
                          disabled={confirming === p.recordId}
                          onClick={() => onConfirm(p.recordId)}
                          style={{ ...buttonStyle, height: 24, marginLeft: 8, opacity: confirming === p.recordId ? 0.6 : 1 }}
                        >
                          <Check className="h-3 w-3" /> Confirm
                        </button>
                      )}
                    </>
                  ) : (
                    <>{p.source} · {fmtDate(p.asOf)}{!p.fresh && ' · stale'}</>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HarvestList({ harvest, prices }) {
  const labelOf = (key) => prices.find((p) => p.item === key)?.label ?? key;
  return (
    <div>
      <div style={titleStyle}>Harvest within 21 days</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(80px, max-content) max-content 1fr', gap: '4px 16px', fontSize: 12 }}>
        {harvest.map((h) => {
          const rel = h.price != null && h.avg8w ? Math.round((h.price / h.avg8w) * 100) : null;
          return [
            <span key={`${h.crop}-c`} style={{ fontWeight: 600, color: 'var(--text)' }}>{labelOf(h.crop)}</span>,
            <span key={`${h.crop}-d`} style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
              {new Date(h.readyDate).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })}
            </span>,
            <span key={`${h.crop}-p`} style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              {h.price == null ? 'No price yet' : `${num(h.price)} now${h.avg8w ? ` · 8-wk avg ${num(h.avg8w)}${rel != null ? ` (${rel}%)` : ''}` : ''}`}
            </span>,
          ];
        })}
      </div>
    </div>
  );
}

function Footer({ freshness, now }) {
  const byJob = Object.fromEntries(freshness.map((f) => [f.job, f]));
  const part = (label, job, validity) => {
    const at = byJob[job]?.lastSuccessAt;
    if (!at) return <span key={job} style={{ color: 'var(--danger)' }}>{label} never updated</span>;
    const stale = now - new Date(at).getTime() > 2 * validity;
    return (
      <span key={job} style={{ color: stale ? 'var(--danger)' : 'var(--text-subtle)' }}>
        {label} updated {job === 'weather' ? fmtDateTime(at) : fmtDate(at)}{stale && ' (stale)'}
      </span>
    );
  };
  return (
    <div style={{ fontSize: 11, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {part('Weather', 'weather', VALIDITY_MS.weather)}
      <span style={{ color: 'var(--text-subtle)' }}>·</span>
      {part('Prices', 'prices', VALIDITY_MS.crop_price)}
    </div>
  );
}

export default function NetworkIntelCard({ networkId, canConfirm = false }) {
  const [state, setState] = useState({ loading: true, error: '', intel: null, freshness: [] });
  const [confirming, setConfirming] = useState(null);
  const [actionError, setActionError] = useState('');
  const [invite, setInvite] = useState({ running: false, text: '', error: '' });

  // Only the latest request may write state, and nothing after unmount.
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [intel, freshness] = await Promise.all([intelApi.getNetworkIntel(networkId), intelApi.getFreshness()]);
      if (id === requestId.current) setState({ loading: false, error: '', intel, freshness });
    } catch (err) {
      if (id === requestId.current) setState({ loading: false, error: apiErrorMessage(err), intel: null, freshness: [] });
    }
  }, [networkId]);

  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    load();
    return () => { requestId.current += 1; };
  }, [load]);

  const confirm = async (recordId) => {
    setConfirming(recordId);
    setActionError('');
    try {
      await intelApi.confirmReport(recordId);
      await load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setConfirming(null);
    }
  };

  const sendInvites = async () => {
    setInvite({ running: true, text: '', error: '' });
    try {
      const res = await intelApi.inviteMembers(networkId);
      setInvite({ running: false, text: inviteSummary(res), error: '' });
    } catch (err) {
      setInvite({ running: false, text: '', error: apiErrorMessage(err) });
    }
  };

  const { loading, error, intel, freshness } = state;
  const muted = { fontSize: 12, color: 'var(--text-subtle)' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ ...titleStyle, marginBottom: 0 }}>
          Weather and prices{intel?.place?.name ? ` · ${intel.place.name}` : ''}
        </div>
      </div>

      {loading && <div style={muted}>Loading…</div>}
      {!loading && error && <div style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</div>}

      {!loading && intel && !intel.place && <div style={muted}>No location set for this network</div>}

      {!loading && intel?.place && (
        <>
          {intel.weather
            ? <WeatherStrip weather={intel.weather} />
            : <div style={muted}>No weather forecast stored for this location yet</div>}
          {intel.prices.length > 0
            ? <PricesTable prices={intel.prices} canConfirm={canConfirm} confirming={confirming} onConfirm={confirm} />
            : <div style={muted}>No prices stored for this network's crops yet</div>}
          {intel.harvest.length > 0 && <HarvestList harvest={intel.harvest} prices={intel.prices} />}
          {actionError && <div style={{ fontSize: 12, color: 'var(--danger)' }}>{actionError}</div>}
        </>
      )}

      {!loading && !error && <Footer freshness={freshness} now={Date.now()} />}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={sendInvites}
          disabled={invite.running}
          style={{ ...buttonStyle, opacity: invite.running ? 0.6 : 1 }}
        >
          {invite.running ? 'Sending…' : 'Invite members to alerts'}
        </button>
        {invite.text && <span style={{ fontSize: 12, color: 'var(--text-muted)' }} role="status">{invite.text}</span>}
        {invite.error && <span style={{ fontSize: 12, color: 'var(--danger)' }} role="alert">{invite.error}</span>}
      </div>
    </div>
  );
}
