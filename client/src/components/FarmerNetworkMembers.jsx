import { useState, useMemo } from 'react';
import { Plus, X, Pencil, Trash2, Phone, MapPin, Users, Check, Link } from './Icons';
import PhoneInput from './PhoneInput.jsx';
import * as networksApi from '../api/farmerNetworks.js';
import { useIsMobile } from '../hooks/use-mobile';

// The farmers who make up a farmer network: a row editor used both when a
// network is created and when farmers are added later, and the modal the team
// uses to view, add, edit and remove a network's farmers.

const inputStyle = {
  width: '100%', padding: '8px 10px', border: '1px solid #e5e7eb',
  borderRadius: 6, fontSize: 12, fontFamily: 'inherit', outline: 'none',
  color: '#111827', background: '#fff', boxSizing: 'border-box',
};
const headStyle = { fontSize: 9, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.07em' };
const iconButtonStyle = {
  width: 28, height: 28, borderRadius: 6,
  border: '1px solid #e5e7eb', background: '#fff',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', color: '#6b7280', flexShrink: 0, padding: 0,
};
const primaryButton = (busy) => ({
  padding: '8px 16px', border: 'none', borderRadius: 6,
  background: busy ? '#9ca3af' : '#1f8a3e', color: '#fff',
  fontSize: 12, fontWeight: 600, cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit',
});
const secondaryButton = {
  padding: '8px 16px', border: '1px solid #e5e7eb', borderRadius: 6, background: '#fff',
  fontSize: 12, fontWeight: 500, cursor: 'pointer', color: '#374151', fontFamily: 'inherit',
};
const dashedButton = {
  alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 4,
  padding: '4px 10px', borderRadius: 6, border: '1px dashed #1f8a3e',
  background: '#fff', color: '#1f8a3e', fontSize: 11, fontWeight: 600,
  cursor: 'pointer', fontFamily: 'inherit',
};

// Shown next to a person whose phone number belongs to an Agribridge account:
// a Farmer Coordinator (can sign in and manage this network) or a farmer
// (uses the WhatsApp bot, often after signing up there themselves).
export function LinkedBadge({ role = 'coordinator', style }) {
  const title = role === 'farmer'
    ? 'Farmer: has an Agribridge account with this phone number, so they can use the WhatsApp bot'
    : 'Farmer Coordinator: has an Agribridge account linked by phone number';
  return (
    <span
      title={title}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 3, verticalAlign: 'middle',
        fontSize: 9, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase',
        color: '#0f766e', background: '#ccfbf1', padding: '1px 6px', borderRadius: 4,
        ...style,
      }}
    >
      <Link size={10} /> {role === 'farmer' ? 'On Agribridge' : 'Linked'}
    </span>
  );
}

export const emptyMemberRow = () => ({ name: '', phoneE164: '', village: '' });

// Turn editor rows into an API payload. Fully blank rows are ignored; a row
// with a phone or village but no name is a mistake worth flagging.
export function cleanMemberRows(rows) {
  const members = [];
  for (const r of rows) {
    const name = r.name.trim();
    const village = r.village.trim();
    if (!name) {
      if (r.phoneE164 || village) return { error: 'Enter a name for every farmer you add.' };
      continue;
    }
    members.push({ name, phoneE164: r.phoneE164 || undefined, village: village || undefined });
  }
  const phones = members.map(m => m.phoneE164).filter(Boolean);
  if (new Set(phones).size !== phones.length) {
    return { error: 'The same phone number is listed for two farmers.' };
  }
  return { members };
}

export function apiErrorMessage(err, fallback) {
  const detail = err?.details?.[0];
  if (detail) return `${detail.path || 'Input'}: ${detail.message}`;
  return err?.message || fallback;
}

export function MemberRowsEditor({ rows, onChange, idPrefix = 'member' }) {
  const isMobile = useIsMobile();
  const setRow = (i, key, value) => onChange(rows.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)));
  const addRow = () => onChange([...rows, emptyMemberRow()]);
  const removeRow = (i) => onChange(rows.filter((_, idx) => idx !== i));

  const columns = isMobile ? '1fr 28px' : '1.1fr 1.3fr 1fr 28px';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {!isMobile && rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: columns, gap: 6 }}>
          <span style={headStyle}>Name</span>
          <span style={headStyle}>Phone</span>
          <span style={headStyle}>Village</span>
          <span />
        </div>
      )}
      {rows.map((r, i) => (
        <div
          key={i}
          style={{
            display: 'grid', gridTemplateColumns: columns, gap: 6, alignItems: isMobile ? 'start' : 'center',
            ...(isMobile ? { paddingBottom: 8, borderBottom: '1px solid #eef0f2' } : {}),
          }}
        >
          <div style={isMobile ? { display: 'flex', flexDirection: 'column', gap: 6 } : { display: 'contents' }}>
            <input
              style={inputStyle} maxLength={120}
              placeholder="Farmer name"
              aria-label={`Farmer ${i + 1} name`}
              id={`${idPrefix}-name-${i}`}
              value={r.name}
              onChange={e => setRow(i, 'name', e.target.value)}
            />
            <PhoneInput
              size="sm"
              placeholder="Phone (optional)"
              autoComplete="off"
              value={r.phoneE164}
              onChange={v => setRow(i, 'phoneE164', v)}
            />
            <input
              style={inputStyle} maxLength={120}
              placeholder="Village (optional)"
              aria-label={`Farmer ${i + 1} village`}
              value={r.village}
              onChange={e => setRow(i, 'village', e.target.value)}
            />
          </div>
          <button
            type="button" onClick={() => removeRow(i)}
            title="Remove row" aria-label={`Remove farmer ${i + 1}`}
            style={iconButtonStyle}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
      <button type="button" onClick={addRow} style={dashedButton}>
        <Plus className="h-3 w-3" /> Add farmer
      </button>
    </div>
  );
}

// `isSelf` is set when a coordinator is looking at their own entry: they can
// fix their name or village but not remove themselves or change their phone,
// which would cut their own access (the server enforces this too).
function MemberItem({ member, networkId, onChanged, isSelf = false }) {
  const [mode, setMode] = useState('view'); // view | edit | confirm-remove
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const startEdit = () => {
    setDraft({ name: member.name, phoneE164: member.phoneE164 || '', village: member.village || '' });
    setError('');
    setMode('edit');
  };

  const save = async (e) => {
    e.preventDefault();
    if (!draft.name.trim()) return setError('Name is required.');
    setBusy(true);
    setError('');
    try {
      const updated = await networksApi.updateMember(networkId, member._id, {
        name: draft.name.trim(),
        phoneE164: draft.phoneE164 || '',
        village: draft.village.trim(),
      });
      onChanged(updated);
      setMode('view');
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to update farmer'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      onChanged(await networksApi.removeMember(networkId, member._id));
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to remove farmer'));
      setBusy(false);
    }
  };

  if (mode === 'edit') {
    return (
      <form onSubmit={save} style={{ padding: '10px 20px', borderBottom: '1px solid #f3f4f6', background: '#f9fafb', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
          <input
            style={inputStyle} maxLength={120} autoFocus aria-label="Farmer name"
            value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
          />
          <PhoneInput size="sm" placeholder="Phone (optional)" autoComplete="off" disabled={isSelf} value={draft.phoneE164} onChange={v => setDraft(d => ({ ...d, phoneE164: v }))} />
          <input
            style={inputStyle} maxLength={120} placeholder="Village (optional)" aria-label="Farmer village"
            value={draft.village} onChange={e => setDraft(d => ({ ...d, village: e.target.value }))}
          />
        </div>
        {error && <div style={{ fontSize: 11, color: '#dc2626' }}>{error}</div>}
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => setMode('view')} style={{ ...secondaryButton, padding: '5px 12px', fontSize: 11 }}>Cancel</button>
          <button type="submit" disabled={busy} style={{ ...primaryButton(busy), padding: '5px 12px', fontSize: 11 }}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    );
  }

  return (
    <div style={{ padding: '10px 20px', borderBottom: '1px solid #f3f4f6' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>
            {member.name}
            {isSelf && <span style={{ fontWeight: 400, color: '#6b7280' }}> (you)</span>}
            {member.linkedUser && <LinkedBadge role={member.linkedUser.role} style={{ marginLeft: 6 }} />}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', marginTop: 2, fontSize: 11, color: '#6b7280' }}>
            {member.phoneE164 ? (
              <a href={`tel:${member.phoneE164}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#374151', fontFamily: 'var(--font-mono)', textDecoration: 'none' }}>
                <Phone className="h-3 w-3" style={{ color: '#9ca3af' }} />{member.phoneE164}
              </a>
            ) : (
              <span style={{ color: '#9ca3af' }}>No phone</span>
            )}
            {member.village && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MapPin className="h-3 w-3" style={{ color: '#9ca3af' }} />{member.village}
              </span>
            )}
          </div>
        </div>
        {mode === 'confirm-remove' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <span style={{ fontSize: 11, color: '#374151' }}>Remove?</span>
            <button type="button" onClick={() => setMode('view')} style={{ ...secondaryButton, padding: '4px 10px', fontSize: 11 }}>No</button>
            <button type="button" disabled={busy} onClick={remove} style={{ ...primaryButton(busy), background: busy ? '#9ca3af' : '#dc2626', padding: '4px 10px', fontSize: 11 }}>
              {busy ? 'Removing…' : 'Remove'}
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button type="button" onClick={startEdit} title="Edit farmer" aria-label={`Edit ${member.name}`} style={iconButtonStyle}>
              <Pencil className="h-3 w-3" />
            </button>
            {!isSelf && (
              <button type="button" onClick={() => { setError(''); setMode('confirm-remove'); }} title="Remove farmer" aria-label={`Remove ${member.name}`} style={iconButtonStyle}>
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
      </div>
      {error && <div style={{ fontSize: 11, color: '#dc2626', marginTop: 4 }}>{error}</div>}
    </div>
  );
}

export function MembersModal({ network, currentUser = null, onClose, onChanged }) {
  const selfPhone = currentUser?.role === 'coordinator' ? currentUser.phoneE164 : null;
  const members = network.members || [];
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(members.length === 0);
  const [rows, setRows] = useState(() => [emptyMemberRow()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return sorted;
    return sorted.filter(m =>
      m.name.toLowerCase().includes(q)
      || m.phoneE164?.includes(q)
      || m.village?.toLowerCase().includes(q));
  }, [members, search]);

  const villages = useMemo(
    () => new Set(members.map(m => m.village?.trim().toLowerCase()).filter(Boolean)).size,
    [members],
  );

  const saveNew = async (e) => {
    e.preventDefault();
    const { members: toAdd, error: rowError } = cleanMemberRows(rows);
    if (rowError) return setError(rowError);
    if (!toAdd.length) return setError('Enter at least one farmer.');
    setSaving(true);
    setError('');
    try {
      onChanged(await networksApi.addMembers(network._id, toAdd));
      setRows([emptyMemberRow()]);
      setAdding(false);
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to add farmers'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: '#fff', borderRadius: 12, width: '100%', maxWidth: 640,
        boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
        display: 'flex', flexDirection: 'column', maxHeight: '90vh', overflow: 'hidden',
      }}>
        {/* Header */}
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#111827' }}>Farmers</div>
            <div style={{ fontSize: 11, color: '#6b7280', marginTop: 1 }}>
              {network.name} · {members.length} {members.length === 1 ? 'farmer' : 'farmers'}
              {villages > 0 && ` across ${villages} ${villages === 1 ? 'village' : 'villages'}`}
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', display: 'flex' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add farmers */}
        <div style={{ padding: '12px 20px', borderBottom: '1px solid #f3f4f6', flexShrink: 0, maxHeight: '45vh', overflowY: 'auto' }}>
          {adding ? (
            <form onSubmit={saveNew} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#374151' }}>Add farmers</div>
              <MemberRowsEditor rows={rows} onChange={setRows} idPrefix="add-member" />
              {error && (
                <div style={{ fontSize: 11, color: '#dc2626', padding: '8px 10px', background: '#fee2e2', borderRadius: 6 }}>{error}</div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                {members.length > 0 && (
                  <button type="button" onClick={() => { setAdding(false); setError(''); setRows([emptyMemberRow()]); }} style={secondaryButton}>Cancel</button>
                )}
                <button type="submit" disabled={saving} style={primaryButton(saving)}>
                  {saving ? 'Saving…' : 'Save farmers'}
                </button>
              </div>
            </form>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 200px' }}>
                <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: '#9ca3af' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text" placeholder="Search farmers by name, phone or village…"
                  value={search} onChange={e => setSearch(e.target.value)}
                  style={{ ...inputStyle, paddingLeft: 30, background: '#f9fafb' }}
                />
              </div>
              <button
                type="button"
                onClick={() => setAdding(true)}
                style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
              >
                <Plus className="h-3 w-3" /> Add farmers
              </button>
            </div>
          )}
        </div>

        {/* Member list */}
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 80 }}>
          {members.length === 0 ? (
            <div style={{ padding: '28px 20px', textAlign: 'center' }}>
              <Users size={28} style={{ color: '#d1d5db', display: 'block', margin: '0 auto 8px' }} />
              <div style={{ fontSize: 12, fontWeight: 600, color: '#374151' }}>No farmers in this network yet</div>
              <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Add the farmers who belong to this group above.</div>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12, color: '#9ca3af' }}>No farmers match “{search}”</div>
          ) : (
            filtered.map(m => (
              <MemberItem
                key={m._id}
                member={m}
                networkId={network._id}
                onChanged={onChanged}
                isSelf={!!selfPhone && m.phoneE164 === selfPhone}
              />
            ))
          )}
        </div>

        <div style={{ padding: '10px 20px', borderTop: '1px solid #f3f4f6', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={{ ...secondaryButton, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Check className="h-3 w-3" /> Done
          </button>
        </div>
      </div>
    </div>
  );
}
