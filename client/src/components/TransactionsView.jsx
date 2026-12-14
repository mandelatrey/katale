import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Plus, Pencil, Trash2, Info } from './Icons';
import { useCommodities } from '../hooks/useCommodities';
import AddCommodityModal from './AddCommodityModal';
import Tooltip from './Tooltip';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardHeader, CardContent } from './ui/card';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from './ui/dropdown-menu';
import { Field, FieldGroup, FieldLabel, FieldDescription, FieldError } from './ui/field';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select';
import * as transactionsApi from '../api/transactions.js';
import * as usersApi from '../api/users.js';
import { toE164 } from '../lib/phone.js';

import StatCard, { StatGrid } from './ui/StatCard';
import DataTable, { ListPanel, PanelSearch, PanelButton, RowMenu, IconText, StatusCell, PriorityCell, MobileRow } from './DataTable';
import { weekOverWeek } from '../lib/trend';
import { ArrowLeftRight, Package, Wallet, Clock, ListFilter } from 'lucide-react';
import { transactionPriority, priorityRank } from '../lib/priority';
import { TXN_STATUS, TXN_TYPE } from '../lib/listMeta';
import { can } from '../lib/permissions.js';

const UGX_TO_USD = 3700;

const PAYMENT_METHODS = [
  { value: 'mobile_money', label: 'Mobile Money' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
];

const PAYMENT_PROVIDERS = {
  mobile_money: ['MTN MoMo', 'Airtel Money'],
  bank_transfer: ['Stanbic Bank', 'DFCU Bank', 'Centenary Bank', 'Equity Bank', 'Absa Uganda'],
  cash: ['Cash'],
  cheque: ['Stanbic Bank', 'DFCU Bank', 'Centenary Bank'],
};

const TRANSACTION_STATUSES = ['all', 'pending', 'confirmed', 'in_transit', 'delivered', 'cancelled'];

function statusLabel(status) {
  return status === 'all'
    ? 'All Statuses'
    : status.replace('_', ' ').replace(/\b\w/g, char => char.toUpperCase());
}

function StatusBadge({ value }) {
  return <Badge variant={value}>{value?.replace('_', ' ')}</Badge>;
}


// One-side (buyer or seller) block with a Company / External party toggle.
// Company mode picks a team member from a dropdown; External mode collects
// name + phone + location so a farmer/broker user can be upserted server-side.
function PartyBlock({
  side, party, onPartyChange,
  userId, onUserIdChange,
  name, onNameChange,
  phone, onPhoneChange,
  location, onLocationChange,
  teamMembers, existingContacts, canPickCompany, canPickTeamMember, currentUser,
  inputClass, triggerClass, labelClass,
}) {
  const title = side === 'buyer' ? 'Buyer' : 'Seller';
  const namePlaceholder = side === 'buyer' ? 'Buyer name' : 'Seller name';

  return (
    <div className="rounded-lg border border-[var(--line-soft)] bg-white px-3 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className={labelClass}>{title}</span>
        {canPickCompany && (
          <div className="inline-flex overflow-hidden rounded-md border border-[var(--line)] text-[12px] font-semibold">
            <button
              type="button"
              onClick={() => onPartyChange('company')}
              className={
                'px-2 py-[3px] transition-colors ' +
                (party === 'company'
                  ? 'bg-[var(--accent-tint)] text-[var(--ink)]'
                  : 'bg-white text-[var(--text-subtle)] hover:text-[var(--text)]')
              }
            >
              Company
            </button>
            <button
              type="button"
              onClick={() => onPartyChange('external')}
              className={
                'px-2 py-[3px] transition-colors border-l border-[var(--line)] ' +
                (party === 'external'
                  ? 'bg-[var(--accent-tint)] text-[var(--ink)]'
                  : 'bg-white text-[var(--text-subtle)] hover:text-[var(--text)]')
              }
            >
              External
            </button>
          </div>
        )}
      </div>

      {party === 'company' ? (
        canPickTeamMember ? (
          <Field>
            <Select value={userId || undefined} onValueChange={onUserIdChange}>
              <SelectTrigger className={triggerClass}>
                <SelectValue placeholder="Select team member" />
              </SelectTrigger>
              <SelectContent>
                {teamMembers.length === 0 ? (
                  <div className="px-2 py-2 text-[12px] text-[var(--text-subtle)]">No team members available</div>
                ) : (
                  teamMembers.map((u) => (
                    <SelectItem key={u._id} value={u._id}>
                      {u.name} ({u.role})
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </Field>
        ) : (
          <div className="flex h-9 w-full items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-[12px] text-[var(--text)]">
            <span className="font-normal">{currentUser?.name || 'You'}</span>
            {currentUser?.role && (
              <span className="rounded-sm bg-[var(--accent-tint)] px-1.5 py-[1px] text-[12px] font-semibold text-[var(--ink)]">
                {currentUser.role}
              </span>
            )}
            <span className="ml-auto text-[12px] text-[var(--text-subtle)]">Attached</span>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {existingContacts && existingContacts.length > 0 && (
            <Select
              value={undefined}
              onValueChange={(id) => {
                const u = existingContacts.find(c => c._id === id);
                if (!u) return;
                onNameChange(u.name || '');
                onPhoneChange(u.phoneE164 || '');
                onLocationChange(u.location || '');
              }}
            >
              <SelectTrigger className={triggerClass + ' text-[var(--accent)]'}>
                <SelectValue placeholder="Pick from existing contacts…" />
              </SelectTrigger>
              <SelectContent>
                {existingContacts.map((u) => (
                  <SelectItem key={u._id} value={u._id}>
                    <span className="flex flex-col text-left">
                      <span>{u.name} <span className="text-[12px] text-[var(--text-subtle)]">({u.role})</span></span>
                      <span className="font-mono text-[12px] text-[var(--text-subtle)]">{u.phoneE164}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <label className="party-field">
            <span>{namePlaceholder}</span>
            <Input
              type="text"
              placeholder="e.g. Nakato Sarah"
              autoComplete="off"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="party-field">
            <span>Phone</span>
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="0700 000 000 or +256 700 000 000"
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="party-field">
            <span>Location</span>
            <Input
              type="text"
              placeholder="e.g. Kalerwe, Kampala"
              value={location}
              onChange={(e) => onLocationChange(e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
      )}
    </div>
  );
}

const fieldLabelClass = "text-[12px] font-semibold text-[var(--text-subtle)]";
const inputClass = "h-9 rounded-lg border-[var(--line)] bg-white text-[12px] text-[var(--text)] placeholder:text-[var(--text-subtle)] focus-visible:border-[var(--accent)] focus-visible:ring-[var(--accent)]/15";
const triggerClass = "h-9 rounded-lg border-[var(--line)] bg-white text-[12px] font-normal text-[var(--text)]";

function localDateInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function transactionDateInputValue(date) {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime())
    ? localDateInputValue()
    : parsed.toISOString().slice(0, 10);
}

// Searchable combobox for the commodity field — replaces Radix Select which
// steals focus from an embedded input on every state change.
function CommodityCombobox({ value, onValueChange, commodities, id }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const filtered = useMemo(() =>
    commodities.filter(c => c.label.toLowerCase().includes(search.toLowerCase())),
    [commodities, search]
  );

  const selected = commodities.find(c => c.key === value);

  // Focus the input immediately when the dropdown opens
  useEffect(() => {
    if (open) {
      // Small delay so the DOM is ready
      const t = setTimeout(() => inputRef.current?.focus(), 10);
      return () => clearTimeout(t);
    } else {
      setSearch('');
    }
  }, [open]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const select = useCallback((key) => {
    onValueChange(key);
    setOpen(false);
  }, [onValueChange]);

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      {/* Trigger */}
      <button
        id={id}
        type="button"
        onClick={() => setOpen(o => !o)}
        className={[
          'group flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-white pl-3.5 pr-3 py-2',
          'text-[13px] font-semibold tracking-[-0.01em] text-[var(--text)] outline-none transition-[color,background-color,border-color,box-shadow,opacity]',
          'shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-[var(--line)]',
          open ? 'border-[var(--accent)] ring-[3px] ring-[var(--accent)]/15' : '',
        ].join(' ')}
      >
        <span className="flex items-center gap-2">
          {selected && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--accent)]">{selected.icon}</span>}
          <span>{selected?.label ?? <span className="text-[var(--text-subtle)] font-normal">Select commodity</span>}</span>
        </span>
        <svg className={`h-4 w-4 shrink-0 text-[var(--text-subtle)] transition-transform duration-150 ${open ? 'rotate-180 text-[var(--accent)]' : ''}`} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/></svg>
      </button>

      {/* Dropdown panel */}
      {open && (
        <div
          className="absolute left-0 right-0 z-[3100] mt-1.5 rounded-lg border border-[var(--line)] bg-white shadow-[0_12px_32px_-8px_rgba(15,23,42,0.14),0_4px_8px_-4px_rgba(15,23,42,0.06)]"
          style={{ top: '100%' }}
        >
          {/* Search input */}
          <div className="px-2 pt-2 pb-1">
            <input
              ref={inputRef}
              className="w-full rounded-md border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-[12px] text-[var(--text)] placeholder:text-[var(--text-subtle)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15"
              placeholder="Search commodities…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') { setOpen(false); }
                if (e.key === 'Enter' && filtered.length > 0) { select(filtered[0].key); }
              }}
            />
          </div>
          {/* List */}
          <div ref={listRef} className="max-h-[220px] overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-[var(--text-subtle)]">No results</div>
            ) : filtered.map(c => (
              <button
                key={c.key}
                type="button"
                onMouseDown={e => { e.preventDefault(); select(c.key); }}
                className={[
                  'relative flex w-full cursor-pointer items-center gap-2.5 rounded-md pl-2.5 pr-9 py-1.5 text-[13px] font-normal text-[var(--text-muted)] transition-colors',
                  'hover:bg-[var(--bg)] hover:text-[var(--text)]',
                  c.key === value ? 'bg-[var(--accent-tint)] text-[var(--ink)]' : '',
                ].join(' ')}
              >
                {c.icon && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--accent)]">{c.icon}</span>}
                <span>{c.label}</span>
                {c.key === value && (
                  <span className="absolute right-3 flex h-4 w-4 items-center justify-center">
                    <svg className="h-3.5 w-3.5 text-[var(--accent)]" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd"/></svg>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TransactionFormModal({ onClose, onSaved, initial, currentUser }) {
  const { commodities, add: addCommodity } = useCommodities();
  const canManageCommodities =
    currentUser?.role === 'admin' || !!currentUser?.permissions?.canManageCommodities;
  const [showAddCommodity, setShowAddCommodity] = useState(false);
  const [pendingCommodityKey, setPendingCommodityKey] = useState(null);
  const isEdit = !!initial;
  const canEditDate = isEdit && currentUser?.role === 'admin';
  const [saving, setSaving]     = useState(false);
  const [formError, setFormError] = useState(null);

  const [form, setForm] = useState(() => initial ? {
    type: initial.type || 'buy',
    commodity: initial.commodity || 'maize',
    quantity: String(initial.quantity ?? ''),
    unitPrice: String(initial.unitPrice ?? ''),
    date: transactionDateInputValue(initial.date),
    buyer: initial.buyer || '',
    seller: initial.seller || '',
    buyerParty: initial.buyerUser ? 'company' : 'external',
    sellerParty: initial.sellerUser ? 'company' : 'external',
    buyerUserId: initial.buyerUser?._id || initial.buyerUser || '',
    sellerUserId: initial.sellerUser?._id || initial.sellerUser || '',
    buyerPhone: initial.buyerUser?.phoneE164 || '',
    sellerPhone: initial.sellerUser?.phoneE164 || '',
    buyerLocation: initial.buyerUser?.location || '',
    sellerLocation: initial.sellerUser?.location || '',
    status: initial.status || 'pending',
    notes: initial.notes || '',
    paymentMethod: '', paymentProvider: '',
  } : {
    type: 'buy', commodity: 'maize', quantity: '', unitPrice: '',
    date: localDateInputValue(),
    buyer: '', seller: '',
    buyerParty: 'external', sellerParty: 'external',
    buyerUserId: '', sellerUserId: '',
    buyerPhone: '', sellerPhone: '',
    buyerLocation: '', sellerLocation: '',
    status: 'pending', notes: '',
    paymentMethod: '', paymentProvider: '',
  });

  // Team members (staff + admin) — used to populate the "Company" party
  // dropdown. Only fetched when the current user has permission to list
  // users (staff/admin); brokers get an empty list and are effectively
  // limited to the External flow.
  const [teamMembers, setTeamMembers] = useState([]);
  // Existing farmers/brokers already in the DB — offered as a quick-pick on
  // the External side so operators don't have to re-type contacts they've
  // already recorded.
  const [existingContacts, setExistingContacts] = useState([]);
  const canPickCompany =
    currentUser?.role === 'admin' || currentUser?.role === 'staff';
  // Only admins may attach another team member. Everyone else is auto-attached
  // to their own userId when they pick the Company party.
  const canPickTeamMember = currentUser?.role === 'admin';

  useEffect(() => {
    if (!canPickCompany) return;
    usersApi.listUsers({})
      .then((users) => {
        const list = Array.isArray(users) ? users : [];
        setTeamMembers(list.filter(u => u.role === 'staff' || u.role === 'admin'));
        setExistingContacts(list.filter(u => u.role === 'farmer' || u.role === 'broker'));
      })
      .catch(() => {});
  }, [canPickCompany]);

  function set(key, val) {
    setForm(f => ({ ...f, [key]: val }));
  }

  // After adding a new commodity, wait until the refreshed commodities list
  // contains it before selecting it — Radix Select drops values that don't
  // match any SelectItem, and the list + form state can commit in separate
  // React renders across the async boundary of add() -> refetch().
  useEffect(() => {
    if (!pendingCommodityKey) return;
    if (commodities.some(c => c.key === pendingCommodityKey)) {
      setForm(f => ({ ...f, commodity: pendingCommodityKey }));
      setPendingCommodityKey(null);
    }
  }, [pendingCommodityKey, commodities]);

  const total = form.quantity && form.unitPrice
    ? Math.round(Number(form.quantity) * Number(form.unitPrice)).toLocaleString()
    : '—';

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError(null);
    if (!form.quantity || !form.unitPrice) { setFormError('Quantity and unit price are required'); return; }
    if (!isEdit && !form.paymentMethod) { setFormError('Payment method is required'); return; }

    setSaving(true);
    try {
      const body = {
        type: form.type,
        commodity: form.commodity,
        quantity: Number(form.quantity),
        unitPrice: Number(form.unitPrice),
        date: (!isEdit || canEditDate) ? form.date : undefined,
        buyer:   form.buyer   || undefined,
        seller:  form.seller  || undefined,
        buyerParty:  form.buyerParty,
        sellerParty: form.sellerParty,
        buyerUserId:  form.buyerParty  === 'company' ? (form.buyerUserId  || undefined) : undefined,
        sellerUserId: form.sellerParty === 'company' ? (form.sellerUserId || undefined) : undefined,
        buyerPhone:     form.buyerParty  === 'external' ? (toE164(form.buyerPhone)  || undefined) : undefined,
        sellerPhone:    form.sellerParty === 'external' ? (toE164(form.sellerPhone) || undefined) : undefined,
        buyerLocation:  form.buyerParty  === 'external' ? (form.buyerLocation  || undefined) : undefined,
        sellerLocation: form.sellerParty === 'external' ? (form.sellerLocation || undefined) : undefined,
        status:  form.status,
        notes:   form.notes   || undefined,
        paymentMethod:   form.paymentMethod   || undefined,
        paymentProvider: form.paymentProvider || undefined,
        paymentPaidBy:   form.buyer  || undefined,
        paymentPaidTo:   form.seller || undefined,
      };
      const saved = isEdit
        ? await transactionsApi.updateTransaction(initial._id, body)
        : await transactionsApi.createTransaction(body);
      onSaved(saved, isEdit);
      onClose();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const providers = form.paymentMethod ? PAYMENT_PROVIDERS[form.paymentMethod] : [];

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="!max-w-[640px] max-h-[90vh] overflow-y-auto border-none bg-transparent p-0 shadow-none ring-0">
        <Card className="overflow-hidden rounded-xl border border-[var(--line)] bg-white shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)]">
          <CardHeader className="space-y-1 border-b border-[var(--surface-sunk)] px-6 pt-5 pb-4">
            <DialogTitle className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--text)]">{isEdit ? 'Edit trade' : 'Record a trade'}</DialogTitle>
            <DialogDescription className="text-xs text-[var(--text-subtle)]">
              {isEdit ? `Update details for ${initial.transactionId || 'this trade'}` : 'A buy or sale, with who it was with and how it was paid.'}
            </DialogDescription>
          </CardHeader>

          <CardContent className="p-0">
            <form onSubmit={handleSubmit} className="flex flex-col gap-5 px-6 pt-5 pb-6">
              <FieldGroup>
                {/* Trade details */}
                <div className={`grid grid-cols-1 gap-3 ${(!isEdit || canEditDate) ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                  <Field>
                    <FieldLabel htmlFor="txn-type" className={fieldLabelClass}>Type</FieldLabel>
                    <Select value={form.type} onValueChange={v => set('type', v)}>
                      <SelectTrigger id="txn-type" className={triggerClass}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="buy">Buy</SelectItem>
                        <SelectItem value="sell">Sell</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <div className="flex items-center justify-between">
                      <FieldLabel htmlFor="txn-commodity" className={fieldLabelClass}>Commodity</FieldLabel>
                      {canManageCommodities && (
                        <button
                          type="button"
                          onClick={() => setShowAddCommodity(true)}
                          className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--accent)] hover:text-[var(--accent-hover)]"
                        >
                          <Plus size={11} /> Add new
                        </button>
                      )}
                    </div>
                    <CommodityCombobox
                        id="txn-commodity"
                        value={form.commodity}
                        onValueChange={v => set('commodity', v)}
                        commodities={commodities}
                      />
                  </Field>
                  {(!isEdit || canEditDate) && (
                    <Field>
                      <FieldLabel htmlFor="txn-date" className={fieldLabelClass}>Date</FieldLabel>
                      <Input
                        id="txn-date"
                        type="date"
                        max={localDateInputValue()}
                        value={form.date}
                        onChange={e => set('date', e.target.value)}
                        required
                        className={inputClass}
                      />
                    </Field>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="txn-qty" className={fieldLabelClass}>Quantity (kg)</FieldLabel>
                    <Input id="txn-qty" type="number" min="1" placeholder="e.g. 500" value={form.quantity} onChange={e => set('quantity', e.target.value)} required className={inputClass} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="txn-price" className={fieldLabelClass}>Unit price (UGX per kg)</FieldLabel>
                    <Input id="txn-price" type="number" min="1" placeholder="e.g. 1200" value={form.unitPrice} onChange={e => set('unitPrice', e.target.value)} required className={inputClass} />
                  </Field>
                </div>

                <Field>
                  <FieldLabel className={fieldLabelClass}>Total amount</FieldLabel>
                  <div className="flex h-9 w-full items-center rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 font-mono text-[12px] font-semibold text-[var(--text)]">
                    {total !== '—' ? `UGX ${total}` : <span className="font-normal text-[var(--text-subtle)]">—</span>}
                  </div>
                </Field>

                {/* Parties */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <PartyBlock
                    side="buyer"
                    party={form.buyerParty}
                    onPartyChange={(p) => setForm(f => ({
                      ...f,
                      buyerParty: p,
                      buyerUserId: p === 'company' && !f.buyerUserId && currentUser?.id ? currentUser.id : f.buyerUserId,
                    }))}
                    userId={form.buyerUserId}
                    onUserIdChange={(v) => set('buyerUserId', v)}
                    name={form.buyer}
                    onNameChange={(v) => set('buyer', v)}
                    phone={form.buyerPhone}
                    onPhoneChange={(v) => set('buyerPhone', v)}
                    location={form.buyerLocation}
                    onLocationChange={(v) => set('buyerLocation', v)}
                    teamMembers={teamMembers}
                    existingContacts={existingContacts}
                    canPickCompany={canPickCompany}
                    canPickTeamMember={canPickTeamMember}
                    currentUser={currentUser}
                    inputClass={inputClass}
                    triggerClass={triggerClass}
                    labelClass={fieldLabelClass}
                  />
                  <PartyBlock
                    side="seller"
                    party={form.sellerParty}
                    onPartyChange={(p) => setForm(f => ({
                      ...f,
                      sellerParty: p,
                      sellerUserId: p === 'company' && !f.sellerUserId && currentUser?.id ? currentUser.id : f.sellerUserId,
                    }))}
                    userId={form.sellerUserId}
                    onUserIdChange={(v) => set('sellerUserId', v)}
                    name={form.seller}
                    onNameChange={(v) => set('seller', v)}
                    phone={form.sellerPhone}
                    onPhoneChange={(v) => set('sellerPhone', v)}
                    location={form.sellerLocation}
                    onLocationChange={(v) => set('sellerLocation', v)}
                    teamMembers={teamMembers}
                    existingContacts={existingContacts}
                    canPickCompany={canPickCompany}
                    canPickTeamMember={canPickTeamMember}
                    currentUser={currentUser}
                    inputClass={inputClass}
                    triggerClass={triggerClass}
                    labelClass={fieldLabelClass}
                  />
                </div>

                {/* Status */}
                <Field>
                  <FieldLabel htmlFor="txn-status" className={fieldLabelClass}>Status</FieldLabel>
                  <Select value={form.status} onValueChange={v => set('status', v)}>
                    <SelectTrigger id="txn-status" className={triggerClass}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['pending', 'confirmed', 'in_transit', 'delivered', 'cancelled'].map(s => (
                        <SelectItem key={s} value={s}>{s.replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase())}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                {/* Payment method — required when creating a new transaction */}
                {!isEdit && (
                  <div className="grid grid-cols-2 gap-3">
                    <Field>
                      <FieldLabel htmlFor="txn-method" className={fieldLabelClass}>Payment method</FieldLabel>
                      <Select value={form.paymentMethod || undefined} onValueChange={v => { set('paymentMethod', v); set('paymentProvider', ''); }}>
                        <SelectTrigger id="txn-method" className={triggerClass}>
                          <SelectValue placeholder="Select payment method" />
                        </SelectTrigger>
                        <SelectContent>
                          {PAYMENT_METHODS.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                    {providers.length > 0 && (
                      <Field>
                        <FieldLabel htmlFor="txn-provider" className={fieldLabelClass}>Provider</FieldLabel>
                        <Select value={form.paymentProvider || undefined} onValueChange={v => set('paymentProvider', v)}>
                          <SelectTrigger id="txn-provider" className={triggerClass}>
                            <SelectValue placeholder="Select provider" />
                          </SelectTrigger>
                          <SelectContent>
                            {providers.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                    {form.paymentMethod && (
                      <FieldDescription className="col-span-2 -mt-1 text-[12px]">
                        A pending payment of UGX {total} will be created and linked to this transaction.
                      </FieldDescription>
                    )}
                  </div>
                )}

                {/* Notes */}
                <Field>
                  <FieldLabel htmlFor="txn-notes" className={fieldLabelClass}>Notes (optional)</FieldLabel>
                  <Textarea id="txn-notes" placeholder="Any additional notes..." value={form.notes} onChange={e => set('notes', e.target.value)} className="min-h-[64px] rounded-lg border-[var(--line)] bg-white text-[13px] text-[var(--text)] focus-visible:border-[var(--accent)] focus-visible:ring-[var(--accent)]/15" />
                </Field>

                {formError && (
                  <FieldError className="rounded-lg border border-[var(--danger-tint)] bg-[var(--danger-tint)] px-3 py-2 text-xs text-[var(--danger)]">
                    {formError}
                  </FieldError>
                )}
              </FieldGroup>

              <div className="mt-1 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-9 rounded-lg border-[var(--line)] bg-white px-4 text-[13px] font-normal text-[var(--text-muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-[var(--accent)] px-5 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] hover:bg-[var(--accent-hover)] focus-visible:ring-[var(--accent)]/25"
            >
              {saving ? 'Saving…' : (isEdit ? 'Save changes' : 'Record trade')}
            </Button>
          </div>
            </form>
          </CardContent>
        </Card>
      </DialogContent>
      {showAddCommodity && (
        <AddCommodityModal
          onClose={() => setShowAddCommodity(false)}
          onSave={async ({ label }) => {
            const created = await addCommodity({ label });
            if (created?.key) setPendingCommodityKey(created.key);
          }}
        />
      )}
    </Dialog>
  );
}

export default function TransactionsView({ currency = 'UGX', isMobile = false, currentUser = null }) {
  // Recording needs permission to add; Edit and Delete need the Transactions
  // Change switch (lib/permissions.js). The server enforces the same.
  const canCreate = can(currentUser, 'transactions', 'create');
  const canChange = can(currentUser, 'transactions', 'write');
  const { commodities } = useCommodities();
  const [transactions, setTransactions] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [commodityFilter, setCommodityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showModal, setShowModal] = useState(false);
  const [editTxn, setEditTxn] = useState(null);
  const [detailsTxn, setDetailsTxn] = useState(null);
  const [deleteTxn, setDeleteTxn] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const countTrend  = weekOverWeek(transactions);
  const volumeTrend = weekOverWeek(transactions, { value: t => t.quantity });
  const valueTrend  = weekOverWeek(transactions, { value: t => t.totalAmount });
  const toUsd = v => currency === 'USD' ? v / UGX_TO_USD : v;

  async function fetchData() {
    try {
      const [txData, statsData] = await Promise.all([
        transactionsApi.listTransactions({ limit: 100 }),
        transactionsApi.getTransactionStats(),
      ]);
      setTransactions(txData);
      setStats(statsData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchData(); }, []);

  function handleCreated(txn) {
    setTransactions(prev => [txn, ...prev]);
    setStats(prev => prev ? { ...prev, total: (prev.total || 0) + 1, pending: (prev.pending || 0) + 1, totalValue: (prev.totalValue || 0) + txn.totalAmount, totalVolume: (prev.totalVolume || 0) + txn.quantity } : prev);
  }

  function handleSaved(txn, wasEdit) {
    if (wasEdit) {
      setTransactions(prev => prev.map(t => t._id === txn._id ? txn : t));
    } else {
      handleCreated(txn);
    }
  }

  async function handleDelete() {
    if (!deleteTxn) return;
    setDeleting(true);
    try {
      await transactionsApi.deleteTransaction(deleteTxn._id);
      setTransactions(prev => prev.filter(t => t._id !== deleteTxn._id));
      setStats(prev => prev ? { ...prev, total: Math.max(0, (prev.total || 0) - 1), totalValue: Math.max(0, (prev.totalValue || 0) - deleteTxn.totalAmount), totalVolume: Math.max(0, (prev.totalVolume || 0) - deleteTxn.quantity) } : prev);
      setDeleteTxn(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeleting(false);
    }
  }

  const filtered = transactions.filter(t => {
    if (commodityFilter !== 'all' && t.commodity !== commodityFilter) return false;
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    return true;
  });

  function fmtAmount(ugx) {
    if (currency === 'USD') return `$${(ugx / UGX_TO_USD).toFixed(2)}`;
    return `UGX ${Math.round(ugx).toLocaleString()}`;
  }

  function fmtDate(d) {
    return new Date(d).toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: '2-digit' });
  }

  const totalVolume = stats?.totalVolume || 0;
  const totalValue  = stats?.totalValue  || 0;
  const activeFilterCount = Number(commodityFilter !== 'all') + Number(statusFilter !== 'all');
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const now = Date.now();
    const q = query.trim().toLowerCase();
    return filtered
      .filter(t => !q || [t.transactionId, t.commodity, t.createdBy?.name].some(v => v?.toLowerCase().includes(q)))
      .map(t => ({ ...t, _priority: transactionPriority(t, now), _comm: commodities.find(c => c.key === t.commodity) }));
  }, [filtered, query, commodities]);

  const columns = [
    { key: 'id', header: 'ID', tip: 'A unique reference number for this trade', cell: t => <span className="cell-id">{t.transactionId}</span>, sort: t => t.transactionId },
    { key: 'date', header: 'Date', tip: 'When this trade took place', cell: t => fmtDate(t.date), sort: t => new Date(t.date).getTime() },
    { key: 'type', header: 'Type', tip: 'Whether you bought or sold the commodity', cell: t => <StatusCell value={t.type} map={TXN_TYPE} />, sort: t => t.type },
    { key: 'commodity', header: 'Commodity', tip: 'The crop or product being traded', cell: t => <IconText icon={t._comm?.icon}>{t._comm?.label || t.commodity}</IconText>, sort: t => t._comm?.label || t.commodity },
    { key: 'qty', header: 'Qty (kg)', tip: 'How many kilograms were traded', align: 'right', cell: t => t.quantity.toLocaleString(), sort: t => t.quantity },
    { key: 'unit', header: 'Unit price', tip: 'The price per kilogram at the time of the trade', align: 'right', cell: t => <span className="cell-muted">{fmtAmount(t.unitPrice)}/kg</span>, sort: t => t.unitPrice },
    { key: 'total', header: 'Total', tip: 'The total money value of this trade', align: 'right', cell: t => fmtAmount(t.totalAmount), sort: t => t.totalAmount },
    { key: 'priority', header: 'Priority', tip: 'How soon this trade needs attention — stale pending and long-running deliveries come first', cell: t => <PriorityCell level={t._priority} />, sort: t => priorityRank(t._priority) },
    { key: 'status', header: 'Status', tip: 'Where this trade is in the process — agreed, on the road, or delivered', cell: t => <StatusCell value={t.status} map={TXN_STATUS} />, sort: t => t.status },
  ];

  const rowActions = t => (
    <RowMenu label={`Actions for ${t.transactionId}`}>
      <DropdownMenuItem onSelect={() => setDetailsTxn(t)} className="gap-2 text-[13px]"><Info size={14} /> View details</DropdownMenuItem>
      {canChange && (<>
        <DropdownMenuItem onSelect={() => setEditTxn(t)} className="gap-2 text-[13px]"><Pencil size={14} /> Edit</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setDeleteTxn(t)} className="gap-2 text-[13px] text-[var(--danger)] focus:bg-[var(--danger-tint)] focus:text-[var(--danger)]"><Trash2 size={14} /> Delete</DropdownMenuItem>
      </>)}
    </RowMenu>
  );

  const mobileRow = t => (
    <MobileRow
      lead={t._comm?.icon}
      title={t._comm?.label || t.commodity}
      trailing={fmtAmount(t.totalAmount)}
      meta={<><StatusCell value={t.status} map={TXN_STATUS} />{t._priority && <PriorityCell level={t._priority} />}<StatusCell value={t.type} map={TXN_TYPE} /></>}
      footer={`${t.transactionId}, ${fmtDate(t.date)}, ${t.quantity.toLocaleString()} kg${t.createdBy?.name ? `, by ${t.createdBy.name}` : ''}`}
    />
  );

  const filterMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PanelButton icon={<ListFilter size={15} />} count={activeFilterCount} aria-label="Filter transactions">Filter</PanelButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(92vw,42rem)] overflow-hidden p-0">
        <div className="border-b border-[var(--line)] p-1.5">
          <DropdownMenuItem onSelect={() => { setCommodityFilter('all'); setStatusFilter('all'); }} disabled={activeFilterCount === 0} className="w-full justify-center font-semibold text-[var(--accent)]">Clear filters</DropdownMenuItem>
        </div>
        <div className="grid grid-cols-2 divide-x divide-[var(--line)]">
          <div className="max-h-[min(70vh,34rem)] overflow-y-auto p-1.5"><DropdownMenuLabel>Commodity</DropdownMenuLabel><DropdownMenuRadioGroup value={commodityFilter} onValueChange={setCommodityFilter}><DropdownMenuRadioItem value="all">All Commodities</DropdownMenuRadioItem>{commodities.map(c => <DropdownMenuRadioItem key={c.key} value={c.key} className="whitespace-normal"><span className="mr-2 inline-flex shrink-0 items-center">{c.icon}</span>{c.label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></div>
          <div className="max-h-[min(70vh,34rem)] overflow-y-auto p-1.5"><DropdownMenuLabel>Status</DropdownMenuLabel><DropdownMenuRadioGroup value={statusFilter} onValueChange={setStatusFilter}>{TRANSACTION_STATUSES.map(status => <DropdownMenuRadioItem key={status} value={status}>{statusLabel(status)}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="dashboard refined-dashboard">
      <header className="section-page-header">
        <h1 className="section-page-title">Transactions</h1>
        {canCreate && (
        <Button
          size="lg"
          onClick={() => setShowModal(true)}
          className="h-11 gap-2 rounded-md bg-[var(--accent)] px-4 text-[14px] font-semibold text-white hover:bg-[var(--accent-hover)] active:translate-y-px"
        >
          <Plus size={15} />
          <span>Record a trade</span>
        </Button>
        )}
      </header>

      <StatGrid hasLead>
        <StatCard
          lead
          label={<Tooltip text="The money value of every trade recorded, added together"><span>Total value</span></Tooltip>}
          icon={<Wallet size={15} />}
          value={toUsd(totalValue)}
          prefix={currency === 'USD' ? '$' : 'UGX'}
          compact={isMobile}
          delta={valueTrend.delta}
          series={valueTrend.series.map(toUsd)}
          loading={loading}
        />
        <StatCard
          label={<Tooltip text="The total weight of goods traded, in kilograms"><span>Volume</span></Tooltip>}
          icon={<Package size={15} />}
          value={totalVolume}
          suffix="kg"
          compact={isMobile}
          delta={volumeTrend.delta}
          series={volumeTrend.series}
          loading={loading}
        />
        <StatCard
          label={<Tooltip text="The number of trades recorded across all markets"><span>Trades</span></Tooltip>}
          icon={<ArrowLeftRight size={15} />}
          value={stats?.total || 0}
          delta={countTrend.delta}
          series={countTrend.series}
          note="All time"
          loading={loading}
        />
        <StatCard
          label={<Tooltip text="Trades agreed but not yet delivered or confirmed"><span>Awaiting confirmation</span></Tooltip>}
          icon={<Clock size={15} />}
          value={stats?.pending || 0}
          note="Agreed, not yet delivered"
          invert
          loading={loading}
        />
      </StatGrid>

      {error && (
        <div style={{ backgroundColor: 'var(--danger-tint)', color: 'var(--danger)', padding: 12, borderRadius: 8, fontSize: 12, border: '1px solid var(--danger-tint)' }}>{error}</div>
      )}

      <ListPanel
        title="Trade records"
        icon={<ArrowLeftRight size={16} />}
        actions={<><PanelSearch value={query} onChange={setQuery} placeholder="Search ID, commodity or person" />{filterMenu}</>}
        footer={!loading && `Showing ${rows.length} of ${transactions.length} transactions`}
      >
        <DataTable
          columns={columns}
          rows={rows}
          loading={loading}
          emptyText={query || activeFilterCount ? 'No trades match these filters.' : 'No trades yet. Record one with New Transaction.'}
          selectable
          onRowClick={setDetailsTxn}
          rowActions={rowActions}
          isMobile={isMobile}
          mobileRow={mobileRow}
          initialSort={{ key: 'date', dir: 'desc' }}
        />
      </ListPanel>

      {showModal && (
        <TransactionFormModal
          onClose={() => setShowModal(false)}
          onSaved={handleSaved}
          currentUser={currentUser}
        />
      )}

      {editTxn && (
        <TransactionFormModal
          initial={editTxn}
          onClose={() => setEditTxn(null)}
          onSaved={handleSaved}
          currentUser={currentUser}
        />
      )}

      {detailsTxn && (
        <TransactionDetailsModal
          txn={detailsTxn}
          fmtAmount={fmtAmount}
          fmtDate={fmtDate}
          onClose={() => setDetailsTxn(null)}
        />
      )}

      {deleteTxn && (
        <DeleteConfirmModal
          txn={deleteTxn}
          saving={deleting}
          onCancel={() => setDeleteTxn(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
}

function TransactionDetailsModal({ txn, fmtAmount, fmtDate, onClose }) {
  const { commodities } = useCommodities();
  const comm = commodities.find(c => c.key === txn.commodity);
  const partyCell = (name, user) => {
    if (!name) return '—';
    if (user) {
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{name}</span>
          {user.phoneE164 && (
            <span className="font-mono text-[12px] text-[var(--text-subtle)]">{user.phoneE164}</span>
          )}
          {user.role && user.role !== 'farmer' && (
            <span className="rounded-sm bg-[var(--accent-tint)] px-1.5 py-[1px] text-[12px] font-semibold text-[var(--ink)]">
              {user.role}
            </span>
          )}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span>{name}</span>
        <span
          title="No user record linked to this name. Add a phone number to link them."
          className="rounded-sm bg-[var(--notice-tint)] px-1.5 py-[1px] text-[12px] font-semibold text-[var(--notice)]"
        >
          Unlinked
        </span>
      </span>
    );
  };
  const rows = [
    ['Transaction ID', txn.transactionId],
    ['Date', fmtDate(txn.date)],
    ['Type', txn.type],
    ['Commodity', comm?.label || txn.commodity],
    ['Quantity', `${txn.quantity?.toLocaleString()} kg`],
    ['Unit price', `${fmtAmount(txn.unitPrice)}/kg`],
    ['Total', fmtAmount(txn.totalAmount)],
    ['From', txn.fromMarket?.name || '—'],
    ['To', txn.toMarket?.name || '—'],
    ['Buyer', partyCell(txn.buyer, txn.buyerUser)],
    ['Seller', partyCell(txn.seller, txn.sellerUser)],
    ['Status', txn.status?.replace('_', ' ')],
    ['Added by', txn.createdBy ? (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span>{txn.createdBy.name}</span>
        {txn.createdBy.role && (
          <span className="rounded-sm bg-[var(--accent-tint)] px-1.5 py-[1px] text-[12px] font-semibold text-[var(--ink)]">
            {txn.createdBy.role}
          </span>
        )}
      </span>
    ) : <span className="normal-case text-[var(--text-subtle)]">System</span>],
  ];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="!max-w-[480px] max-h-[90vh] overflow-y-auto border-none bg-transparent p-0 shadow-none ring-0">
        <Card className="overflow-hidden rounded-xl border border-[var(--line)] bg-white shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)]">
          <CardHeader className="space-y-1 border-b border-[var(--surface-sunk)] px-6 pt-5 pb-4">
            <DialogTitle className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--text)]">Transaction details</DialogTitle>
            <DialogDescription className="text-xs text-[var(--text-subtle)]">
              {txn.transactionId}
            </DialogDescription>
          </CardHeader>
          <CardContent className="p-0">
            <dl className="divide-y divide-[var(--surface-sunk)]">
              {rows.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[110px_1fr] gap-4 px-6 py-2.5">
                  <dt className="text-[12px] font-semibold text-[var(--text-subtle)]">{label}</dt>
                  <dd className="text-[13px] font-normal capitalize text-[var(--text)]">{value}</dd>
                </div>
              ))}
              {txn.notes && (
                <div className="grid grid-cols-[110px_1fr] gap-4 px-6 py-2.5">
                  <dt className="text-[12px] font-semibold text-[var(--text-subtle)]">Notes</dt>
                  <dd className="text-[13px] text-[var(--text-muted)]">{txn.notes}</dd>
                </div>
              )}
            </dl>
            {((txn.buyer && !txn.buyerUser) || (txn.seller && !txn.sellerUser)) && (
              <div className="mx-6 mb-4 rounded-md border border-[var(--notice-tint)] bg-[var(--notice-tint)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--notice)]">
                <span className="mr-1 font-semibold">Unlinked</span>
                means the name was recorded on this transaction but no user record exists in the platform yet — the phone number wasn&apos;t supplied at the time. To link them, edit this transaction and add the person&apos;s phone number in the buyer or seller block; a farmer user will be created (or matched to an existing phone) and attached to this trade.
              </div>
            )}
            <div className="flex justify-end border-t border-[var(--surface-sunk)] px-6 py-4">
              <Button
                variant="outline"
                onClick={onClose}
                className="h-9 rounded-lg border-[var(--line)] bg-white px-4 text-[13px] font-normal text-[var(--text-muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
              >
                Close
              </Button>
            </div>
          </CardContent>
        </Card>
      </DialogContent>
    </Dialog>
  );
}

function DeleteConfirmModal({ txn, saving, onCancel, onConfirm }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="!max-w-[400px] border-none bg-transparent p-0 shadow-none ring-0">
        <Card className="overflow-hidden rounded-xl border border-[var(--line)] bg-white shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)]">
          <CardHeader className="space-y-1 border-b border-[var(--surface-sunk)] px-6 pt-5 pb-4">
            <DialogTitle className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--text)]">Delete transaction?</DialogTitle>
            <DialogDescription className="text-xs text-[var(--text-subtle)]">
              {txn.transactionId} will be permanently removed along with any linked payment records. This cannot be undone.
            </DialogDescription>
          </CardHeader>
          <CardContent className="flex justify-end gap-2 px-6 py-4">
            <Button
              variant="outline"
              onClick={onCancel}
              disabled={saving}
              className="h-9 rounded-lg border-[var(--line)] bg-white px-4 text-[13px] font-normal text-[var(--text-muted)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
            >
              Cancel
            </Button>
            <Button
              onClick={onConfirm}
              disabled={saving}
              className="h-9 rounded-lg bg-[var(--danger)] px-5 text-[13px] font-semibold text-white hover:bg-[var(--danger)] focus-visible:ring-[var(--danger)]/25"
            >
              {saving ? 'Deleting…' : 'Delete'}
            </Button>
          </CardContent>
        </Card>
      </DialogContent>
    </Dialog>
  );
}
