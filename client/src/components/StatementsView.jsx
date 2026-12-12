import { useState, useEffect } from 'react';
import { ChevronRight } from './Icons';
import Tooltip from './Tooltip';
import * as statementsApi from '../api/statements.js';
import StatCard, { StatGrid } from './ui/StatCard';
import { Wallet, ArrowUpRight, ArrowDownRight, FileText, CalendarRange, ArrowDownLeft } from 'lucide-react';
import { ListPanel, IconText } from './DataTable';

const UGX_TO_USD = 3700;

function StatementRow({ statement, currency, expanded, onToggle }) {
  const fmtAmount = ugx => currency === 'USD' ? `$${(ugx / UGX_TO_USD).toFixed(2)}` : `UGX ${Math.round(ugx).toLocaleString()}`;
  const netChange = statement.closingBalance - statement.openingBalance;
  const isPositive = netChange >= 0;
  return (
    <div style={{ borderBottom: '1px solid var(--line-soft)', overflow: 'hidden' }}>
      <div onClick={onToggle} style={{ display: 'flex', alignItems: 'center', padding: '14px 16px', cursor: 'pointer', gap: 12, transition: 'background 0.15s' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
        <div style={{ transform: expanded ? 'rotate(90deg)' : 'rotate(0)', transition: 'transform 0.2s', color: 'var(--text-subtle)' }}><ChevronRight size={14} /></div>
        <div style={{ flex: 1 }}><div style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-base)', color: 'var(--gray-900)' }}><Tooltip text="Click to expand and see every individual transaction for this month"><span>{statement.period}</span></Tooltip></div><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-subtle)', marginTop: 2 }}>{statement.entries?.length || 0} entries</div></div>
        <div style={{ textAlign: 'right' }}><div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', color: 'var(--gray-900)' }}>{fmtAmount(statement.closingBalance)}</div><div style={{ fontSize: 'var(--text-2xs)', color: isPositive ? 'var(--accent)' : 'var(--danger)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>{isPositive ? '+' : ''}{fmtAmount(netChange)} net</div></div>
        <div className="statement-summary-totals" style={{ display: 'flex', gap: 16, minWidth: 200, justifyContent: 'flex-end' }}>
          <div style={{ textAlign: 'center' }}><Tooltip text="Money coming in — sales, fees, and other revenue"><div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-subtle)' }}>Income</div></Tooltip><div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', color: 'var(--accent)', fontWeight: 'var(--weight-semibold)' }}>{fmtAmount(statement.totalIncome)}</div></div>
          <div style={{ textAlign: 'center' }}><Tooltip text="Money going out — transport costs, salaries, and other expenses"><div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-subtle)' }}>Expenses</div></Tooltip><div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', color: 'var(--danger)', fontWeight: 'var(--weight-semibold)' }}>{fmtAmount(statement.totalExpenses)}</div></div>
        </div>
      </div>
      {expanded && statement.entries?.length > 0 && <div className="dt-scroll" style={{ background: 'var(--bg)', borderTop: '1px solid var(--line-soft)' }}><table className="dt" style={{ minWidth: 640, background: 'transparent' }}><thead><tr><th>Date</th><th>Description</th><th>Type</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Balance</th><th>Reference</th></tr></thead><tbody>{statement.entries.map((entry, index) => <tr key={index}><td>{new Date(entry.date).toLocaleDateString('en-UG', { day: 'numeric', month: 'short' })}</td><td>{entry.description}</td><td><IconText icon={entry.type === 'income' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />} tone={entry.type === 'income' ? 'green' : 'red'}>{entry.type === 'income' ? 'Income' : 'Expense'}</IconText></td><td className="is-num" style={{ textAlign: 'right', color: entry.type === 'income' ? 'var(--green-700)' : 'var(--danger)' }}>{entry.type === 'income' ? '+' : '-'}{fmtAmount(entry.amount)}</td><td style={{ textAlign: 'right' }} className="cell-muted">{fmtAmount(entry.balance)}</td><td className="cell-ref">{entry.reference || '—'}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

export default function StatementsView({ currency = 'UGX', isMobile = false }) {
  const [statements, setStatements] = useState([]);
  const [detailCache, setDetailCache] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(null);

  useEffect(() => {
    async function fetchStatements() {
      try { setStatements(await statementsApi.listStatements()); } catch (err) { setError(err.message); } finally { setLoading(false); }
    }
    fetchStatements();
  }, []);

  async function handleToggle(statement) {
    if (expandedId === statement._id) { setExpandedId(null); return; }
    setExpandedId(statement._id);
    if (!detailCache[statement._id]) {
      setLoadingDetail(statement._id);
      try { const detail = await statementsApi.getStatement(statement._id); setDetailCache(previous => ({ ...previous, [statement._id]: detail })); } catch (e) { /* Summary remains available. */ } finally { setLoadingDetail(null); }
    }
  }

  const fmtAmount = ugx => currency === 'USD' ? `$${(ugx / UGX_TO_USD).toFixed(2)}` : `UGX ${Math.round(ugx).toLocaleString()}`;
  const latest = statements[0];

  return (
    <div className="dashboard refined-dashboard">
      <header className="section-page-header"><h1 className="section-page-title">Statements</h1></header>
      <StatGrid hasLead>
        <StatCard lead label={<Tooltip text="Your account balance at the end of the most recent period"><span>Current balance</span></Tooltip>} icon={<Wallet size={15} />} value={loading ? '—' : fmtAmount(latest?.closingBalance || 0)} note={latest?.period || 'Latest period'} loading={loading} />
        <StatCard label={<Tooltip text="Money received this month from sales, fees and other income"><span>Income this month</span></Tooltip>} icon={<ArrowUpRight size={15} />} value={loading ? '—' : fmtAmount(latest?.totalIncome || 0)} note="Revenue collected" loading={loading} />
        <StatCard label={<Tooltip text="Money spent this month on transport, salaries and other costs"><span>Expenses this month</span></Tooltip>} icon={<ArrowDownRight size={15} />} value={loading ? '—' : fmtAmount(latest?.totalExpenses || 0)} note="Costs incurred" invert loading={loading} />
        <StatCard label={<Tooltip text="How many monthly account summaries have been recorded"><span>Statement periods</span></Tooltip>} icon={<FileText size={15} />} value={statements.length} note="Monthly records" loading={loading} />
      </StatGrid>
      {error && <div style={{ backgroundColor: 'var(--danger-tint)', color: 'var(--danger)', padding: 12, borderRadius: 8, fontSize: 12, marginBottom: 16, border: '1px solid var(--danger-tint)' }}>{error}</div>}
      <ListPanel title="Monthly statements" icon={<CalendarRange size={16} />}>
        {loading ? Array(4).fill(0).map((_, index) => <div key={index} style={{ padding: 16, borderBottom: '1px solid var(--line-soft)' }}><div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><div className="dash-skeleton" style={{ height: 16, width: 120, borderRadius: 4 }} /><div className="dash-skeleton" style={{ height: 14, width: 60, borderRadius: 4, marginLeft: 'auto' }} /></div></div>) : statements.length === 0 ? <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-subtle)', fontSize: 'var(--text-sm)' }}>No statements found</div> : statements.map(statement => { const expanded = expandedId === statement._id; const detail = detailCache[statement._id]; return <div key={statement._id}>{loadingDetail === statement._id && expanded && <div style={{ textAlign: 'center', padding: 8, fontSize: 12, color: 'var(--text-subtle)' }}>Loading entries…</div>}<StatementRow statement={detail ? { ...statement, entries: detail.entries } : statement} currency={currency} expanded={expanded} onToggle={() => handleToggle(statement)} /></div>; })}
      </ListPanel>
    </div>
  );
}