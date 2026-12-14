import { useState, useEffect, useMemo } from 'react';
import { Wallet, Clock, Smartphone, CircleCheck, CreditCard, ListFilter, Copy } from 'lucide-react';
import Tooltip from './Tooltip';
import StatCard, { StatGrid } from './ui/StatCard';
import { can } from '../lib/permissions.js';
import DataTable, { ListPanel, PanelSearch, PanelButton, RowMenu, IconText, StatusCell, PriorityCell, PersonCell, MobileRow } from './DataTable';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from './ui/dropdown-menu';
import { weekOverWeek } from '../lib/trend';
import { paymentPriority, priorityRank } from '../lib/priority';
import { PAYMENT_STATUS, PAYMENT_METHOD } from '../lib/listMeta';
import * as paymentsApi from '../api/payments.js';

const UGX_TO_USD = 3700;

export default function PaymentsView({ currency = 'UGX', isMobile = false, currentUser = null }) {
  // Changing a status needs the Payments Change switch (lib/permissions.js).
  const canChange = can(currentUser, 'payments', 'write');
  const [payments, setPayments] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [updatingPaymentId, setUpdatingPaymentId] = useState(null);

  useEffect(() => {
    async function fetchData() {
      try {
        const [pmtData, statsData] = await Promise.all([
          paymentsApi.listPayments({ limit: 100 }),
          paymentsApi.getPaymentStats(),
        ]);
        setPayments(pmtData);
        setStats(statsData);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  // Compute priority once per row so sorting and rendering agree.
  const rows = useMemo(() => {
    const now = Date.now();
    return payments.map(p => ({ ...p, _priority: paymentPriority(p, now) }));
  }, [payments]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(p => {
      if (methodFilter !== 'all' && p.method !== methodFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (q && ![p.paymentId, p.paidBy, p.provider, p.reference].some(v => v?.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, methodFilter, statusFilter, query]);

  const toCur = ugx => (currency === 'USD' ? ugx / UGX_TO_USD : ugx);
  const curLabel = currency === 'USD' ? '$' : 'UGX';
  function fmtAmount(ugx) {
    if (currency === 'USD') return `$${(ugx / UGX_TO_USD).toFixed(2)}`;
    return `UGX ${Math.round(ugx).toLocaleString()}`;
  }
  function fmtDate(d) {
    return new Date(d).toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: '2-digit' });
  }

  const collectedTrend = weekOverWeek(payments, { value: p => p.amount, where: p => p.status === 'completed' });
  const successRate = stats?.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;
  const mobileMoneyPct = stats?.total > 0 ? Math.round((stats.mobileMoney / stats.total) * 100) : 0;
  const activeFilterCount = Number(methodFilter !== 'all') + Number(statusFilter !== 'all');

  const pending = payments.filter(p => p.status === 'pending');
  const totalPending = pending.reduce((s, p) => s + (p.amount || 0), 0);

  /* ── Columns ── */
  const columns = [
    { key: 'id', header: 'Payment ID', tip: 'A unique reference number for this payment',
      cell: p => <span className="cell-id">{p.paymentId}</span>, sort: p => p.paymentId },
    { key: 'date', header: 'Date', tip: 'When this payment was made',
      cell: p => fmtDate(p.date), sort: p => new Date(p.date).getTime() },
    { key: 'paidBy', header: 'Paid by', tip: 'Who made the payment',
      cell: p => <PersonCell name={p.paidBy} />, sort: p => p.paidBy?.toLowerCase() },
    { key: 'amount', header: 'Amount', tip: 'How much money was paid', align: 'right',
      cell: p => fmtAmount(p.amount), sort: p => p.amount },
    { key: 'method', header: 'Method', tip: 'How the payment was made, and the service used',
      cell: p => {
        const m = PAYMENT_METHOD[p.method];
        const Icon = m?.icon;
        return (
          <span title={m?.label}>
            <IconText icon={Icon && <Icon size={14} />}>{p.provider || m?.label || '—'}</IconText>
          </span>
        );
      },
      sort: p => p.method },
    { key: 'priority', header: 'Priority', tip: 'How soon this needs attention — failed and overdue payments come first',
      cell: p => <PriorityCell level={p._priority} />, sort: p => priorityRank(p._priority) },
    { key: 'status', header: 'Status', tip: 'Whether the payment went through, is still waiting, or had a problem',
      cell: p => <StatusCell value={p.status} map={PAYMENT_STATUS} />, sort: p => p.status },
    { key: 'ref', header: 'Reference', tip: 'A code you can use to trace this payment in your bank or mobile money records',
      cell: p => <span className="cell-ref">{p.reference || '—'}</span> },
  ];

  const copy = text => text && navigator.clipboard?.writeText(text);

  async function changePaymentStatus(payment, status) {
    setUpdatingPaymentId(payment._id);
    try {
      const updated = await paymentsApi.updatePaymentStatus(payment._id, status);
      setPayments(current => current.map(item => item._id === updated._id ? updated : item));
      setStats(await paymentsApi.getPaymentStats());
    } catch (err) {
      setError(err.message);
    } finally {
      setUpdatingPaymentId(null);
    }
  }

  const rowActions = p => (
    <RowMenu label={`Actions for ${p.paymentId}`}>
      {canChange && Object.entries(PAYMENT_STATUS).filter(([status]) => status !== p.status).map(([status, meta]) => (
        <DropdownMenuItem
          key={status}
          onSelect={() => changePaymentStatus(p, status)}
          disabled={updatingPaymentId === p._id}
          className="gap-2 text-[13px]"
        >
          <meta.icon size={14} /> Mark as {meta.label.toLowerCase()}
        </DropdownMenuItem>
      ))}
      {canChange && <DropdownMenuSeparator />}
      <DropdownMenuItem onSelect={() => copy(p.paymentId)} className="gap-2 text-[13px]"><Copy size={14} /> Copy payment ID</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copy(p.reference)} disabled={!p.reference} className="gap-2 text-[13px]"><Copy size={14} /> Copy reference</DropdownMenuItem>
    </RowMenu>
  );

  const mobileRow = p => {
    const m = PAYMENT_METHOD[p.method];
    const Icon = m?.icon;
    return (
      <MobileRow
        title={p.paidBy || p.paymentId}
        trailing={fmtAmount(p.amount)}
        meta={<>
          <StatusCell value={p.status} map={PAYMENT_STATUS} />
          {p._priority && <PriorityCell level={p._priority} />}
          <IconText icon={Icon && <Icon size={13} />} muted>{p.provider || m?.label}</IconText>
        </>}
        footer={`${p.paymentId}, ${fmtDate(p.date)}${p.reference ? `, ref ${p.reference}` : ''}`}
      />
    );
  };

  const filterMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PanelButton icon={<ListFilter size={15} />} count={activeFilterCount} aria-label="Filter payments">Filter</PanelButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Method</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={methodFilter} onValueChange={setMethodFilter}>
          <DropdownMenuRadioItem value="all">All methods</DropdownMenuRadioItem>
          {Object.entries(PAYMENT_METHOD).map(([k, m]) => <DropdownMenuRadioItem key={k} value={k}>{m.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Status</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={statusFilter} onValueChange={setStatusFilter}>
          <DropdownMenuRadioItem value="all">All statuses</DropdownMenuRadioItem>
          {Object.entries(PAYMENT_STATUS).map(([k, s]) => <DropdownMenuRadioItem key={k} value={k}>{s.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        {activeFilterCount > 0 && (<>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => { setMethodFilter('all'); setStatusFilter('all'); }} className="justify-center font-semibold text-[var(--accent)]">Clear filters</DropdownMenuItem>
        </>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="dashboard payments-dashboard">
      <header className="payments-page-header">
        <h1 className="payments-page-title">Payments</h1>
      </header>

      {!loading && !bannerDismissed && pending.length > 0 && (
        <div role="status" className="payment-alert">
          <span>{pending.length} payment{pending.length === 1 ? ' is' : 's are'} still pending, worth <span className="figure">{fmtAmount(totalPending)}</span>. Sort by priority to see which to chase first.</span>
          <button onClick={() => setBannerDismissed(true)} aria-label="Dismiss this notice" className="payment-alert-dismiss">&times;</button>
        </div>
      )}

      <StatGrid hasLead>
        <StatCard lead label={<Tooltip text="Money owed that has not been received yet"><span>Still to collect</span></Tooltip>}
          icon={<Clock size={15} />} value={toCur(stats?.totalPending || 0)} prefix={curLabel}
          note={`${pending.length} payment${pending.length === 1 ? '' : 's'} pending`} invert loading={loading} />
        <StatCard label={<Tooltip text="Money received from completed payments"><span>Collected</span></Tooltip>}
          icon={<Wallet size={15} />} value={toCur(stats?.totalCollected || 0)} prefix={curLabel}
          delta={collectedTrend.delta} series={collectedTrend.series.map(toCur)} note="Completed payments" loading={loading} />
        <StatCard label={<Tooltip text="The share of payments made through MTN MoMo or Airtel Money"><span>Paid by mobile money</span></Tooltip>}
          icon={<Smartphone size={15} />} value={mobileMoneyPct} suffix="%" note="Of all payments" loading={loading} />
        <StatCard label={<Tooltip text="Of all payments attempted, the share that went through"><span>Completed</span></Tooltip>}
          icon={<CircleCheck size={15} />} value={successRate} suffix="%" note="Of payments attempted" loading={loading} />
      </StatGrid>

      {error && (
        <div style={{ backgroundColor: 'var(--danger-tint)', color: 'var(--danger)', padding: 12, borderRadius: 8, fontSize: 12, border: '1px solid var(--danger-tint)' }}>{error}</div>
      )}

      <ListPanel
        title="Payment records"
        icon={<CreditCard size={16} />}
        actions={<>
          <PanelSearch value={query} onChange={setQuery} placeholder="Search name, ID, reference" />
          {filterMenu}
        </>}
        footer={!loading && `Showing ${filtered.length} of ${payments.length} payments`}
      >
        <DataTable
          columns={columns}
          rows={filtered}
          loading={loading}
          emptyText={query || activeFilterCount ? 'No payments match these filters.' : 'No payments recorded yet.'}
          selectable
          rowActions={rowActions}
          isMobile={isMobile}
          mobileRow={mobileRow}
          initialSort={{ key: 'date', dir: 'desc' }}
        />
      </ListPanel>
    </div>
  );
}
