import { useState, useEffect } from 'react';
import Tooltip from './Tooltip';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from './ui/dropdown-menu';
import * as reportsApi from '../api/reports.js';
import StatCard, { StatGrid } from './ui/StatCard';
import DataTable, { ListPanel, PanelSearch, PanelButton, MobileRow, StatusCell } from './DataTable';
import { FileText, TrendingUp, BarChart3, Map, ListFilter } from 'lucide-react';
import { REPORT_TYPE } from '../lib/listMeta';

const TYPE_FILTER_OPTIONS = ['all', 'price_trend', 'trade_volume', 'market_activity', 'regional_summary'];

const TYPE_META = {
  price_trend:       { label: 'Price trend',       color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  trade_volume:      { label: 'Trade volume',       color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  market_activity:   { label: 'Market activity',   color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  regional_summary:  { label: 'Regional summary',  color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
};

const TYPE_TIPS = {
  price_trend:      'Shows how the price of a commodity has changed over time',
  trade_volume:     'Shows how much of a commodity was bought and sold in a period',
  market_activity:  'A summary of what happened at a specific market',
  regional_summary: 'An overview of trade across an entire region',
};

export default function ReportsView({ currency = 'UGX', isMobile = false }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [typeFilter, setTypeFilter] = useState('all');

  useEffect(() => {
    async function fetchReports() {
      try {
        const data = await reportsApi.listReports({ limit: 50 });
        setReports(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    fetchReports();
  }, []);

  const filtered = typeFilter === 'all' ? reports : reports.filter(r => r.type === typeFilter);
  const [query, setQuery] = useState('');
  const rows = filtered.filter(r => !query || [r.title, r.commodity, r.region].some(v => v?.toLowerCase().includes(query.toLowerCase())));

  const countByType = (type) => reports.filter(r => r.type === type).length;

  const genDate = d => new Date(d).toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: 'numeric' });
  const columns = [
    { key: 'title', header: 'Report', cell: r => <span className="cell-title">{r.title}</span>, sort: r => r.title },
    { key: 'type', header: 'Type', cell: r => <StatusCell value={r.type} map={REPORT_TYPE} />, sort: r => r.type },
    { key: 'period', header: 'Period', tip: 'The time window this report covers', cell: r => r.period || '—' },
    { key: 'region', header: 'Region', tip: 'Which part of Uganda this report covers', cell: r => r.region || 'All', sort: r => r.region },
    { key: 'commodity', header: 'Commodity', cell: r => r.commodity ? <span style={{ textTransform: 'capitalize' }}>{r.commodity.replace(/_/g, ' ')}</span> : <span className="cell-muted">—</span>, sort: r => r.commodity },
    { key: 'generated', header: 'Generated', cell: r => genDate(r.generatedAt), sort: r => new Date(r.generatedAt).getTime() },
  ];
  const filterMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><PanelButton icon={<ListFilter size={15} />} count={Number(typeFilter !== 'all')} aria-label="Filter reports">Filter</PanelButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Report type</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={typeFilter} onValueChange={setTypeFilter}>
          {TYPE_FILTER_OPTIONS.map(t => <DropdownMenuRadioItem key={t} value={t}>{t === 'all' ? 'All reports' : REPORT_TYPE[t]?.label || t}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="dashboard refined-dashboard">
      <header className="section-page-header">
        <h1 className="section-page-title">Reports</h1>
      </header>

      <StatGrid>
        <StatCard label={<Tooltip text="The total number of reports generated across all categories"><span>Reports</span></Tooltip>} icon={<FileText size={15} />} value={reports.length} note="All time" loading={loading} />
        <StatCard label={<Tooltip text="Reports showing how the price of a commodity has changed over time"><span>Price trends</span></Tooltip>} icon={<TrendingUp size={15} />} value={countByType('price_trend')} note="Commodity price analysis" loading={loading} />
        <StatCard label={<Tooltip text="Reports showing how much of a commodity was bought and sold in a period"><span>Trade volume</span></Tooltip>} icon={<BarChart3 size={15} />} value={countByType('trade_volume')} note="Volume and value" loading={loading} />
        <StatCard label={<Tooltip text="Reports covering activity at specific markets or across an entire region"><span>Regional</span></Tooltip>} icon={<Map size={15} />} value={countByType('regional_summary') + countByType('market_activity')} note="Activity and summaries" loading={loading} />
      </StatGrid>

      {error && (
        <div style={{ backgroundColor: 'var(--danger-tint)', color: 'var(--danger)', padding: 12, borderRadius: 8, fontSize: 12, marginBottom: 16, border: '1px solid var(--danger-tint)' }}>{error}</div>
      )}

      <ListPanel title="All reports" icon={<FileText size={16} />} actions={<><PanelSearch value={query} onChange={setQuery} placeholder="Search reports" />{filterMenu}</>} footer={!loading && `Showing ${rows.length} of ${reports.length} reports`}>
        <DataTable
          columns={columns}
          rows={rows}
          loading={loading}
          emptyText="No reports yet."
          isMobile={isMobile}
          mobileRow={r => <MobileRow title={r.title} meta={<><StatusCell value={r.type} map={REPORT_TYPE} />{r.region && r.region !== 'All' && <span>{r.region}</span>}</>} footer={`${r.period || ''}${r.period ? '. ' : ''}Generated ${genDate(r.generatedAt)}`} />}
          initialSort={{ key: 'generated', dir: 'desc' }}
        />
      </ListPanel>
    </div>
  );
}
