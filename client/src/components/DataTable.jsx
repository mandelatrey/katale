import { forwardRef, useMemo, useState } from 'react';
import { ArrowUp, ArrowDown, ArrowUpDown, Search, MoreVertical } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from './ui/dropdown-menu';
import Tooltip from './Tooltip';
import { PRIORITY } from '../lib/priority';

/* ═══ Panel frame ═══════════════════════════════════════════════════════════
   Same two-layer shell as StatCard: tinted frame with a header row, white inset body. */

export function ListPanel({ title, icon, actions, footer, children }) {
  return (
    <section className="lp">
      <header className="lp-head">
        <div className="lp-heading">
          {icon && <span className="lp-icon" aria-hidden="true">{icon}</span>}
          <h2 className="lp-title">{title}</h2>
        </div>
        {actions && <div className="lp-actions">{actions}</div>}
      </header>
      <div className="lp-body">{children}</div>
      {footer && <div className="lp-foot">{footer}</div>}
    </section>
  );
}

export function PanelSearch({ value, onChange, placeholder = 'Search' }) {
  return (
    <label className="lp-search">
      <Search size={15} aria-hidden="true" />
      <input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

// forwardRef so it works as <DropdownMenuTrigger asChild>
export const PanelButton = forwardRef(function PanelButton({ icon, children, count, square, ...props }, ref) {
  return (
    <button ref={ref} type="button" className={square ? 'lp-btn is-square' : 'lp-btn'} {...props}>
      {icon}
      {children && <span>{children}</span>}
      {count > 0 && <span className="lp-btn-count">{count}</span>}
    </button>
  );
});

/* ═══ Table ═════════════════════════════════════════════════════════════════
   columns: [{ key, header, tip?, cell: row => node, sort?: row => value, align?: 'right', width? }]
   On phones pass isMobile + mobileRow(row) and it renders one stacked surface instead. */

export default function DataTable({
  columns,
  rows,
  rowKey = '_id',
  loading = false,
  emptyText = 'Nothing here yet',
  onRowClick,
  rowActions,               // row => <RowMenu>…</RowMenu>
  selectable = false,
  bulkActions,              // selectedRows => node, shown when something is selected
  isMobile = false,
  mobileRow,                // row => <MobileRow … />
  initialSort = null,       // { key, dir: 'asc' | 'desc' }
}) {
  const [sort, setSort] = useState(initialSort);
  const [selected, setSelected] = useState(() => new Set());

  const sorted = useMemo(() => {
    const col = sort && columns.find(c => c.key === sort.key);
    if (!col?.sort) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.sort(a), vb = col.sort(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;           // empties always last
      if (vb == null) return -1;
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    });
  }, [rows, columns, sort]);

  const keyOf = r => r[rowKey];
  const visibleKeys = sorted.map(keyOf);
  const selCount = visibleKeys.filter(k => selected.has(k)).length;
  const allSel = selCount > 0 && selCount === visibleKeys.length;

  function toggleSort(col) {
    if (!col.sort) return;
    setSort(s => s?.key !== col.key ? { key: col.key, dir: 'desc' }
      : s.dir === 'desc' ? { key: col.key, dir: 'asc' } : null);
  }
  function toggleRow(k) {
    setSelected(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });
  }
  function toggleAll() {
    setSelected(allSel ? new Set() : new Set(visibleKeys));
  }

  const bulkBar = selectable && selCount > 0 && (
    <div className="dt-bulk">
      <span>{selCount} selected</span>
      <div className="dt-bulk-actions">
        {bulkActions?.(sorted.filter(r => selected.has(keyOf(r))))}
        <button type="button" className="dt-link" onClick={() => setSelected(new Set())}>Clear</button>
      </div>
    </div>
  );

  /* ── Phone: one continuous surface, rows divided by hairlines ── */
  if (isMobile) {
    return (
      <>
        {bulkBar}
        {loading ? (
          <ul className="dt-mlist">{Array.from({ length: 6 }, (_, i) => <li key={i} className="dt-mrow"><div className="dash-skeleton" style={{ height: 38, borderRadius: 6 }} /></li>)}</ul>
        ) : sorted.length === 0 ? (
          <div className="dt-empty">{emptyText}</div>
        ) : (
          <ul className="dt-mlist">
            {sorted.map(row => (
              <li
                key={keyOf(row)}
                className={onRowClick ? 'dt-mrow is-clickable' : 'dt-mrow'}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={onRowClick ? e => { if (e.key === 'Enter') onRowClick(row); } : undefined}
                tabIndex={onRowClick ? 0 : undefined}
              >
                <div className="dt-mrow-main">{mobileRow(row)}</div>
                {rowActions && <div className="dt-mrow-menu" onClick={e => e.stopPropagation()}>{rowActions(row)}</div>}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  /* ── Desktop table ── */
  const colCount = columns.length + (selectable ? 1 : 0) + (rowActions ? 1 : 0);
  return (
    <>
      {bulkBar}
      <div className="dt-scroll">
        <table className="dt">
          <thead>
            <tr>
              {selectable && (
                <th className="dt-check">
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={allSel}
                    ref={el => { if (el) el.indeterminate = selCount > 0 && !allSel; }}
                    onChange={toggleAll}
                    disabled={loading || sorted.length === 0}
                  />
                </th>
              )}
              {columns.map(col => {
                const active = sort?.key === col.key;
                const label = col.tip ? <Tooltip text={col.tip}><span>{col.header}</span></Tooltip> : col.header;
                return (
                  <th
                    key={col.key}
                    style={{ width: col.width, textAlign: col.align }}
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {col.sort ? (
                      <button type="button" className={active ? 'dt-sort is-active' : 'dt-sort'} onClick={() => toggleSort(col)}>
                        {label}
                        {active ? (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} />}
                      </button>
                    ) : label}
                  </th>
                );
              })}
              {rowActions && <th className="dt-menu"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 8 }, (_, i) => (
                <tr key={i}>
                  {Array.from({ length: colCount }, (_, j) => (
                    <td key={j}><div className="dash-skeleton" style={{ height: 14, borderRadius: 4, width: j % 3 === 0 ? 80 : 64 }} /></td>
                  ))}
                </tr>
              ))
            ) : sorted.length === 0 ? (
              <tr><td colSpan={colCount} className="dt-empty">{emptyText}</td></tr>
            ) : (
              sorted.map(row => {
                const k = keyOf(row);
                const isSel = selected.has(k);
                return (
                  <tr
                    key={k}
                    className={[onRowClick && 'is-clickable', isSel && 'is-selected'].filter(Boolean).join(' ') || undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                  >
                    {selectable && (
                      <td className="dt-check" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label="Select row" checked={isSel} onChange={() => toggleRow(k)} />
                      </td>
                    )}
                    {columns.map(col => (
                      <td key={col.key} style={{ textAlign: col.align }} className={col.align === 'right' ? 'is-num' : undefined}>
                        {col.cell(row)}
                      </td>
                    ))}
                    {rowActions && <td className="dt-menu" onClick={e => e.stopPropagation()}>{rowActions(row)}</td>}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ═══ Row menu (vertical dots, as in Kravio) ════════════════════════════════ */

export function RowMenu({ label = 'Row actions', children }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} className="dt-kebab"><MoreVertical size={16} /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[168px]">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ═══ Cells ═════════════════════════════════════════════════════════════════ */

// Icon carries the colour, text stays neutral — this is what makes Kravio's status column calm.
export function IconText({ icon, tone = 'gray', children, muted }) {
  return (
    <span className={muted ? 'cell-it is-muted' : 'cell-it'}>
      {icon && <span className={`cell-it-icon tone-${tone}`} aria-hidden="true">{icon}</span>}
      <span className="cell-it-text">{children}</span>
    </span>
  );
}

export function StatusCell({ value, map }) {
  const m = map[value];
  if (!m) return <span className="cell-muted">{value || '—'}</span>;
  const Icon = m.icon;
  return <IconText icon={Icon && <Icon size={14} strokeWidth={2} />} tone={m.tone}>{m.label}</IconText>;
}

export function PriorityCell({ level }) {
  const p = PRIORITY[level];
  if (!p) return <span className="cell-muted" aria-label="No priority">—</span>;
  return (
    <span className="cell-it">
      <svg className={`prio-bars tone-${p.tone}`} width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
        {[0, 1, 2].map(i => (
          <rect key={i} x={i * 5} y={8 - i * 4} width="3" height={4 + i * 4} rx="1"
            fill="currentColor" opacity={i < p.bars ? 1 : 0.22} />
        ))}
      </svg>
      <span className="cell-it-text">{p.label}</span>
    </span>
  );
}

const AVATAR_TONES = ['var(--line-soft)', 'var(--notice-tint)', 'var(--notice-tint)', 'var(--notice-tint)', 'var(--danger-tint)', 'var(--line-soft)'];
export function PersonCell({ name, sub }) {
  if (!name) return <span className="cell-muted">—</span>;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase();
  const tone = AVATAR_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <span className="cell-person">
      <span className="cell-avatar" style={{ background: tone }} aria-hidden="true">{initials}</span>
      <span className="cell-person-text">
        <span className="cell-person-name">{name}</span>
        {sub && <span className="cell-person-sub">{sub}</span>}
      </span>
    </span>
  );
}

/* ═══ Phone row layout ══════════════════════════════════════════════════════ */

export function MobileRow({ title, lead, trailing, meta, footer }) {
  return (
    <>
      <div className="mrow-top">
        <span className="mrow-title">{lead}{title}</span>
        {trailing && <span className="mrow-trailing">{trailing}</span>}
      </div>
      {meta && <div className="mrow-meta">{meta}</div>}
      {footer && <div className="mrow-foot">{footer}</div>}
    </>
  );
}
