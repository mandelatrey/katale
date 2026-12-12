import { useState, useMemo } from 'react';
import { Plus, X, Pencil, Trash2, Phone, MapPin, Users, Check, Link } from './Icons';
import PhoneInput from './PhoneInput.jsx';
import * as networksApi from '../api/farmerNetworks.js';
import { useIsMobile } from '../hooks/use-mobile';

// The farmers who make up a farmer network: a row editor used both when a
// network is created and when farmers are added later, and the modal the team
// uses to view, add, edit and remove a network's farmers.

const inputStyle = {
  width: '100%', minHeight: 40, padding: '8px 10px', border: '1px solid var(--line-field)',
  borderRadius: 6, fontSize: 14, fontFamily: 'inherit',
  color: 'var(--text)', background: 'var(--surface)', boxSizing: 'border-box',
};
const headStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-subtle)' };
const iconButtonStyle = {
  width: 28, height: 28, borderRadius: 6,
  border: '1px solid var(--line)', background: 'var(--surface)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', color: 'var(--text-subtle)', flexShrink: 0, padding: 0,
};
const primaryButton = (busy) => ({
  padding: '8px 16px', border: 'none', borderRadius: 6,
  background: busy ? 'var(--text-subtle)' : 'var(--accent)', color: 'var(--text-on-accent)',
  fontSize: 12, fontWeight: 600, cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit',
});
const secondaryButton = {
  padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)',
  fontSize: 12, fontWeight: 400, cursor: 'pointer', color: 'var(--text-muted)', fontFamily: 'inherit',
};
const dashedButton = {
  alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 4,
  padding: '4px 10px', borderRadius: 6, border: '1px dashed var(--accent)',
  background: 'var(--surface)', color: 'var(--accent)', fontSize: 12, fontWeight: 600,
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
        fontSize: 12, fontWeight: 600,
        color: 'var(--notice)', background: 'var(--notice-tint)', padding: '1px 6px', borderRadius: 4,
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
            ...(isMobile ? { paddingBottom: 8, borderBottom: '1px solid var(--surface-sunk)' } : {}),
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
      <form onSubmit={save} style={{ padding: '10px 20px', borderBottom: '1px solid var(--surface-sunk)', background: 'var(--bg)', display: 'flex', flexDirection: 'column', gap: 6 }}>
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
        {error && <div style={{ fontSize: 12, color: 'var(--danger)' }}>{error}</div>}
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => setMode('view')} style={{ ...secondaryButton, padding: '5px 12px', fontSize: 12 }}>Cancel</button>
          <button type="submit" disabled={busy} style={{ ...primaryButton(busy), padding: '5px 12px', fontSize: 12 }}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    );
  }

  return (
    <div style={{ padding: '10px 20px', borderBottom: '1px solid var(--surface-sunk)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
            {member.name}
            {isSelf && <span style={{ fontWeight: 400, color: 'var(--text-subtle)' }}> (you)</span>}
            {member.linkedUser && <LinkedBadge role={member.linkedUser.role} style={{ marginLeft: 6 }} />}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', marginTop: 2, fontSize: 12, color: 'var(--text-subtle)' }}>
            {member.phoneE164 ? (
              <a href={`tel:${member.phoneE164}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', textDecoration: 'none' }}>
                <Phone className="h-3 w-3" style={{ color: 'var(--text-subtle)' }} />{member.phoneE164}
              </a>
            ) : (
              <span style={{ color: 'var(--text-subtle)' }}>No phone</span>
            )}
            {member.village && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <MapPin className="h-3 w-3" style={{ color: 'var(--text-subtle)' }} />{member.village}
              </span>
            )}
          </div>
        </div>
        {mode === 'confirm-remove' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Remove?</span>
            <button type="button" onClick={() => setMode('view')} style={{ ...secondaryButton, padding: '4px 10px', fontSize: 12 }}>No</button>
            <button type="button" disabled={busy} onClick={remove} style={{ ...primaryButton(busy), background: busy ? 'var(--text-subtle)' : 'var(--danger)', padding: '4px 10px', fontSize: 12 }}>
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
      {error && <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }}>{error}</div>}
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
        background: 'rgba(0,0,0,0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 640,
        boxShadow: 'var(--shadow-lg)',
        display: 'flex', flexDirection: 'column', maxHeight: '90vh', overflow: 'hidden',
      }}>
        {/* Header */}
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--surface-sunk)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Farmers</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 1 }}>
              {network.name}, {members.length} {members.length === 1 ? 'farmer' : 'farmers'}
              {villages > 0 && ` across ${villages} ${villages === 1 ? 'village' : 'villages'}`}
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-subtle)', display: 'flex' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add farmers */}
        <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--surface-sunk)', flexShrink: 0, maxHeight: '45vh', overflowY: 'auto' }}>
          {adding ? (
            <form onSubmit={saveNew} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Add farmers</div>
              <MemberRowsEditor rows={rows} onChange={setRows} idPrefix="add-member" />
              {error && (
                <div style={{ fontSize: 12, color: 'var(--danger)', padding: '8px 10px', background: 'var(--danger-tint)', borderRadius: 6 }}>{error}</div>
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
                <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: 'var(--text-subtle)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text" placeholder="Search farmers by name, phone or village…"
                  value={search} onChange={e => setSearch(e.target.value)}
                  style={{ ...inputStyle, paddingLeft: 30, background: 'var(--bg)' }}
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
              <Users size={28} style={{ color: 'var(--line)', display: 'block', margin: '0 auto 8px' }} />
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>No farmers in this network yet</div>
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 2 }}>Add the farmers who belong to this group above.</div>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12, color: 'var(--text-subtle)' }}>No farmers match “{search}”</div>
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

        <div style={{ padding: '10px 20px', borderTop: '1px solid var(--surface-sunk)', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={{ ...secondaryButton, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Check className="h-3 w-3" /> Done
          </button>
        </div>
      </div>
    </div>
  );
}
