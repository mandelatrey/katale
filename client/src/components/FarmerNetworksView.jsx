import { useState, useEffect, useCallback, useMemo } from 'react';
import { Network, Plus, Trash2, Pencil, X, Phone, MapPin, MessageCircle, Calendar, ChevronDown, ChevronRight, Users } from './Icons';
import * as networksApi from '../api/farmerNetworks.js';
import { useCommodities } from '../hooks/useCommodities';
import NetworkIntelCard from './NetworkIntelCard.jsx';
import PhoneInput from './PhoneInput.jsx';
import { MemberRowsEditor, MembersModal, LinkedBadge, cleanMemberRows, apiErrorMessage, emptyMemberRow } from './FarmerNetworkMembers.jsx';

// Team-only page for recording farmer group networks: what each group grows,
// when each crop should be ready, and who on the ground the team can call.

const DAY_MS = 24 * 60 * 60 * 1000;
const SOON_DAYS = 30;

const FILTERS = [
  { key: 'all',    label: 'All networks' },
  { key: 'soon',   label: `Harvest within ${SOON_DAYS} days` },
  { key: 'undated', label: 'No harvest date' },
];

// Ready dates are calendar dates stored as UTC midnight. Compare them against
// today's local calendar date (also as UTC midnight) so a crop due "today"
// never shows as yesterday or tomorrow because of the timezone offset.
function todayUtc() {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

function daysUntil(date) {
  if (!date) return null;
  return Math.round((new Date(date).getTime() - todayUtc()) / DAY_MS);
}

function formatDate(date) {
  if (!date) return '';
  const d = new Date(date);
  const sameYear = d.getUTCFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, {
    timeZone: 'UTC', day: 'numeric', month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function relativeDays(days) {
  if (days === null) return 'No date';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 0) return `in ${days} days`;
  if (days === -1) return 'Yesterday';
  return `${-days} days ago`;
}

// Past = already ready (grey), within 14 days = imminent (blue),
// within 30 = upcoming (green), later = neutral.
function readinessStyle(days) {
  if (days === null) return { color: 'var(--text-subtle)', bg: 'var(--surface-sunk)', border: 'var(--line)' };
  if (days < 0)      return { color: 'var(--text-subtle)', bg: 'var(--surface-sunk)', border: 'var(--line)' };
  if (days <= 14)    return { color: 'var(--notice)', bg: 'var(--notice-tint)', border: 'var(--notice-tint)' };
  if (days <= SOON_DAYS) return { color: 'var(--accent)', bg: 'var(--accent-tint)', border: 'var(--green-200)' };
  return { color: 'var(--text-muted)', bg: 'var(--surface)', border: 'var(--line)' };
}

function nextHarvest(network) {
  const upcoming = (network.crops || [])
    .map(c => ({ ...c, days: daysUntil(c.readyDate) }))
    .filter(c => c.days !== null && c.days >= 0)
    .sort((a, b) => a.days - b.days);
  return upcoming[0] || null;
}

function whatsappLink(phoneE164) {
  return `https://wa.me/${String(phoneE164).replace(/\D/g, '')}`;
}

const inputStyle = {
  width: '100%', minHeight: 40, padding: '8px 10px', border: '1px solid var(--line-field)',
  borderRadius: 6, fontSize: 14, fontFamily: 'inherit',
  color: 'var(--text)', background: 'var(--surface)', boxSizing: 'border-box',
};
const labelStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 4 };
const sectionTitleStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-subtle)' };
const iconButtonStyle = {
  width: 28, height: 28, borderRadius: 6,
  border: '1px solid var(--line)', background: 'var(--surface)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', color: 'var(--text-subtle)', flexShrink: 0,
};

function Required() {
  return <span style={{ color: 'var(--danger)', marginLeft: 2 }}>*</span>;
}

function CropChip({ crop }) {
  const days = daysUntil(crop.readyDate);
  const s = readinessStyle(days);
  return (
    <span
      title={crop.readyDate ? `${crop.crop}: ready ${formatDate(crop.readyDate)} (${relativeDays(days)})` : `${crop.crop}: no harvest date yet`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        fontSize: 12, padding: '2px 8px', borderRadius: 5,
        color: s.color, background: s.bg, border: `1px solid ${s.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ fontWeight: 600, color: 'var(--text)' }}>{crop.crop}</span>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
        {crop.readyDate ? formatDate(crop.readyDate) : '—'}
      </span>
    </span>
  );
}

function NetworkRow({ network, isMobile, canManageNetworks, canConfirm, onEdit, onDelete, onManageMembers }) {
  const [expanded, setExpanded] = useState(false);
  const next = nextHarvest(network);
  const { contact = {} } = network;
  const memberCount = network.members?.length || 0;

  return (
    <div style={{ borderBottom: '1px solid var(--surface-sunk)' }}>
      <div
        style={{
          display: 'flex', alignItems: isMobile ? 'stretch' : 'flex-start', gap: isMobile ? 10 : 20,
          flexDirection: isMobile ? 'column' : 'row',
          padding: '14px 20px',
        }}
        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
      >
        {/* Network identity + crops */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              onClick={() => setExpanded(v => !v)}
              title={expanded ? 'Hide details' : 'Show details'}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--text-subtle)', display: 'flex' }}
            >
              {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{network.name}</span>
            {next && (
              <span style={{ fontSize: 12, fontWeight: 600, color: readinessStyle(next.days).color }}>
                Next: {next.crop} {relativeDays(next.days)}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 14px', marginTop: 3, marginLeft: 20 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <MapPin className="h-3 w-3" style={{ color: 'var(--text-subtle)' }} />
              <span style={{ fontSize: 12, color: 'var(--text-subtle)' }}>{network.location}</span>
            </span>
            <button
              onClick={() => onManageMembers(network)}
              title="View and manage the farmers in this network"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                padding: '1px 8px', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit',
                border: `1px solid ${memberCount ? 'var(--green-200)' : 'var(--line)'}`,
                background: memberCount ? 'var(--green-50)' : 'var(--surface)',
                color: memberCount ? 'var(--accent)' : 'var(--text-subtle)',
                fontSize: 12, fontWeight: 600,
              }}
            >
              <Users className="h-3 w-3" />
              {memberCount ? `${memberCount} ${memberCount === 1 ? 'farmer' : 'farmers'}` : 'Add farmers'}
            </button>
            {canManageNetworks && network.coordinators?.length > 0 && (
              <span
                title="Farmer coordinator accounts linked to this network by phone number"
                style={{ fontSize: 12, color: 'var(--notice)' }}
              >
                Coordinator: {network.coordinators.map(c => c.name).join(', ')}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, marginLeft: 20 }}>
            {network.crops?.length
              ? network.crops.map(c => <CropChip key={c.crop} crop={c} />)
              : <span style={{ fontSize: 12, color: 'var(--text-subtle)' }}>No crops recorded</span>}
          </div>
        </div>

        {/* Contact person */}
        <div style={{
          width: isMobile ? 'auto' : 230, flexShrink: 0,
          marginLeft: isMobile ? 20 : 0,
          paddingLeft: isMobile ? 0 : 16,
          borderLeft: isMobile ? 'none' : '1px solid var(--surface-sunk)',
        }}>
          <div style={{ ...sectionTitleStyle, marginBottom: 4 }}>Contact person</div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
            {contact.name}
            {contact.role && <span style={{ fontWeight: 400, color: 'var(--text-subtle)' }}>, {contact.role}</span>}
            {contact.linkedUser && <LinkedBadge role={contact.linkedUser.role} style={{ marginLeft: 6 }} />}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
            <a
              href={`tel:${contact.phoneE164}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', textDecoration: 'none' }}
              title="Call"
            >
              <Phone className="h-3 w-3" style={{ color: 'var(--text-subtle)' }} />
              {contact.phoneE164}
            </a>
            <a
              href={whatsappLink(contact.phoneE164)}
              target="_blank" rel="noreferrer"
              title="Message on WhatsApp"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12, fontWeight: 600, color: 'var(--accent)', textDecoration: 'none' }}
            >
              <MessageCircle className="h-3 w-3" />
              WhatsApp
            </a>
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: isMobile ? 20 : 0 }}>
          <button
            onClick={() => onEdit(network)}
            title="Edit network"
            style={iconButtonStyle}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.color = 'var(--accent)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--line)'; e.currentTarget.style.color = 'var(--text-subtle)'; }}
          >
            <Pencil className="h-3 w-3" />
          </button>
          {canManageNetworks && (
            <button
              onClick={() => onDelete(network)}
              title="Remove network"
              style={iconButtonStyle}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--danger)'; e.currentTarget.style.color = 'var(--danger)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--line)'; e.currentTarget.style.color = 'var(--text-subtle)'; }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div style={{
          margin: '0 20px 14px 40px', padding: '12px 16px', minWidth: 0,
          background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--line-soft)',
          display: 'flex', flexDirection: 'column', gap: 12,
        }}>
          {network.crops?.length > 0 && (
            <div>
              <div style={{ ...sectionTitleStyle, marginBottom: 6 }}>Harvest readiness</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(100px, max-content) max-content max-content', gap: '4px 16px', fontSize: 12 }}>
                {network.crops.map(c => {
                  const days = daysUntil(c.readyDate);
                  return [
                    <span key={`${c.crop}-n`} style={{ fontWeight: 600, color: 'var(--text)' }}>{c.crop}</span>,
                    <span key={`${c.crop}-d`} style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>{c.readyDate ? formatDate(c.readyDate) : '—'}</span>,
                    <span key={`${c.crop}-r`} style={{ color: readinessStyle(days).color }}>{relativeDays(days)}</span>,
                  ];
                })}
              </div>
            </div>
          )}
          <NetworkIntelCard networkId={network._id} canConfirm={canConfirm} />
          <div>
            <div style={{ ...sectionTitleStyle, marginBottom: 4 }}>Notes</div>
            <div style={{ fontSize: 12, color: network.notes ? 'var(--text-muted)' : 'var(--text-subtle)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
              {network.notes || 'No notes'}
            </div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
            Added {formatDate(network.createdAt)}{network.createdBy?.name ? ` by ${network.createdBy.name}` : ''}
            {network.updatedAt && network.updatedAt !== network.createdAt && `. Updated ${formatDate(network.updatedAt)}`}
          </div>
        </div>
      )}
    </div>
  );
}

function emptyForm() {
  return {
    name: '', location: '', notes: '',
    members: [emptyMemberRow()],
    crops: [{ crop: '', readyDate: '' }],
    contact: { name: '', role: '', phoneE164: '' },
  };
}

function formFromNetwork(n) {
  return {
    name: n.name || '',
    location: n.location || '',
    notes: n.notes || '',
    crops: n.crops?.length
      ? n.crops.map(c => ({ crop: c.crop, readyDate: c.readyDate ? String(c.readyDate).slice(0, 10) : '' }))
      : [{ crop: '', readyDate: '' }],
    contact: {
      name: n.contact?.name || '',
      role: n.contact?.role || '',
      phoneE164: n.contact?.phoneE164 || '',
    },
  };
}

// `restricted` is the farmer coordinator's view: they can change crops,
// harvest dates and notes, but the name, location and contact person are
// read-only (the server enforces the same rule).
function NetworkFormModal({ network, restricted = false, onClose, onSave }) {
  const isEdit = !!network;
  const { commodities } = useCommodities();
  const [form, setForm] = useState(() => (isEdit ? formFromNetwork(network) : emptyForm()));
  const fieldStyle = restricted ? { ...inputStyle, background: 'var(--surface-sunk)', color: 'var(--text-subtle)' } : inputStyle;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const setField = (key, value) => setForm(f => ({ ...f, [key]: value }));
  const setContact = (key, value) => setForm(f => ({ ...f, contact: { ...f.contact, [key]: value } }));
  const setCrop = (i, key, value) => setForm(f => ({
    ...f, crops: f.crops.map((c, idx) => (idx === i ? { ...c, [key]: value } : c)),
  }));
  const addCrop = () => setForm(f => ({ ...f, crops: [...f.crops, { crop: '', readyDate: '' }] }));
  const removeCrop = (i) => setForm(f => ({ ...f, crops: f.crops.filter((_, idx) => idx !== i) }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Ignore blank crop rows; a date without a crop name is a mistake.
    const crops = [];
    for (const c of form.crops) {
      const crop = c.crop.trim();
      if (!crop) {
        if (c.readyDate) return setError('Enter a crop name for every harvest date.');
        continue;
      }
      crops.push({ crop, readyDate: c.readyDate || undefined });
    }
    const names = crops.map(c => c.crop.toLowerCase());
    if (new Set(names).size !== names.length) {
      return setError('Each crop can only be listed once.');
    }
    if (!form.contact.phoneE164) {
      return setError('Enter a phone number for the contact person.');
    }
    // Farmers are only sent when creating; after that they are managed from
    // the network's Farmers panel.
    let members;
    if (!isEdit) {
      const cleaned = cleanMemberRows(form.members);
      if (cleaned.error) return setError(cleaned.error);
      members = cleaned.members;
    }

    setSaving(true);
    try {
      if (restricted) {
        await onSave({ crops, notes: form.notes.trim() });
        onClose();
        return;
      }
      await onSave({
        name: form.name.trim(),
        location: form.location.trim(),
        crops,
        notes: form.notes.trim(),
        contact: {
          name: form.contact.name.trim(),
          role: form.contact.role.trim(),
          phoneE164: form.contact.phoneE164,
        },
        ...(members ? { members } : {}),
      });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'Failed to save network'));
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
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--surface-sunk)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{isEdit ? 'Edit farmer network' : 'Add a farmer network'}</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 1 }}>
              {restricted
                ? 'Update this group’s crops, harvest dates and notes'
                : isEdit ? 'Update this group’s crops, harvest dates and contact' : 'Record a farmer group, what it grows and who to contact'}
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-subtle)', display: 'flex' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Network details */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={labelStyle} htmlFor="network-name">Network name<Required /></label>
              <input
                id="network-name" style={fieldStyle} disabled={restricted} required maxLength={160}
                placeholder="e.g. Bukomansimbi Maize Growers"
                value={form.name}
                onChange={e => setField('name', e.target.value)}
              />
            </div>
            <div>
              <label style={labelStyle} htmlFor="network-location">Location<Required /></label>
              <input
                id="network-location" style={fieldStyle} disabled={restricted} required maxLength={200}
                placeholder="e.g. Kibinge sub-county, Bukomansimbi"
                value={form.location}
                onChange={e => setField('location', e.target.value)}
              />
            </div>
          </div>

          {/* Crops + readiness */}
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Crops grown</span>
              <span style={{ fontSize: 12, color: 'var(--text-subtle)' }}>When do the farmers expect each harvest to be ready?</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--line-soft)' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px 28px', gap: 6 }}>
                <span style={{ ...sectionTitleStyle, fontSize: 12 }}>Crop</span>
                <span style={{ ...sectionTitleStyle, fontSize: 12 }}>Ready by</span>
                <span />
              </div>
              {form.crops.map((c, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 150px 28px', gap: 6, alignItems: 'center' }}>
                  <input
                    style={inputStyle} list="network-crop-options" maxLength={80}
                    placeholder="e.g. Maize"
                    aria-label={`Crop ${i + 1}`}
                    value={c.crop}
                    onChange={e => setCrop(i, 'crop', e.target.value)}
                  />
                  <input
                    type="date" style={inputStyle}
                    aria-label={`Ready date for crop ${i + 1}`}
                    value={c.readyDate}
                    onChange={e => setCrop(i, 'readyDate', e.target.value)}
                  />
                  <button
                    type="button" onClick={() => removeCrop(i)}
                    title="Remove crop" aria-label={`Remove crop ${i + 1}`}
                    style={{ ...iconButtonStyle, visibility: form.crops.length > 1 ? 'visible' : 'hidden' }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <button
                type="button" onClick={addCrop}
                style={{
                  alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2,
                  padding: '4px 10px', borderRadius: 6, border: '1px dashed var(--accent)',
                  background: 'var(--surface)', color: 'var(--accent)', fontSize: 12, fontWeight: 600,
                  cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                <Plus className="h-3 w-3" /> Add crop
              </button>
              <datalist id="network-crop-options">
                {commodities.map(c => <option key={c.key} value={c.label} />)}
              </datalist>
            </div>
          </div>

          {/* Contact person */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 2 }}>Contact person</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 8 }}>The representative the team reaches for this group.</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={labelStyle} htmlFor="contact-name">Name<Required /></label>
                <input
                  id="contact-name" style={fieldStyle} disabled={restricted} required maxLength={120}
                  placeholder="e.g. Sarah Nakato"
                  value={form.contact.name}
                  onChange={e => setContact('name', e.target.value)}
                />
              </div>
              <div>
                <label style={labelStyle} htmlFor="contact-role">Role in group</label>
                <input
                  id="contact-role" style={fieldStyle} disabled={restricted} maxLength={80}
                  placeholder="e.g. Chairperson"
                  value={form.contact.role}
                  onChange={e => setContact('role', e.target.value)}
                />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Phone<Required /></label>
                <PhoneInput
                  size="sm"
                  disabled={restricted}
                  value={form.contact.phoneE164}
                  onChange={(v) => setContact('phoneE164', v)}
                />
              </div>
            </div>
            {restricted && (
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 6 }}>
                Only the Agribridge team can change the network name, location or contact person.
              </div>
            )}
          </div>

          {/* Farmers in the network */}
          {isEdit ? (
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', padding: '8px 10px', background: 'var(--bg)', borderRadius: 6, border: '1px solid var(--line-soft)' }}>
              This network has {network.members?.length || 0} {network.members?.length === 1 ? 'farmer' : 'farmers'}. Add, edit or remove farmers with the <strong>Farmers</strong> button on the network.
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>Farmers in this network</span>
                <span style={{ fontSize: 12, color: 'var(--text-subtle)' }}>Optional. You can also add farmers later.</span>
              </div>
              <div style={{ padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--line-soft)' }}>
                <MemberRowsEditor rows={form.members} onChange={rows => setField('members', rows)} idPrefix="new-member" />
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label style={labelStyle} htmlFor="network-notes">Notes</label>
            <textarea
              id="network-notes" rows={4} maxLength={4000}
              style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.5 }}
              placeholder="Group size, expected volumes, quality, access roads, payment preferences…"
              value={form.notes}
              onChange={e => setField('notes', e.target.value)}
            />
          </div>

          {error && (
            <div style={{ fontSize: 12, color: 'var(--danger)', padding: '8px 10px', background: 'var(--danger-tint)', borderRadius: 6 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 4 }}>
            <button
              type="button" onClick={onClose}
              style={{ padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, fontWeight: 400, cursor: 'pointer', color: 'var(--text-muted)', fontFamily: 'inherit' }}
            >
              Cancel
            </button>
            <button
              type="submit" disabled={saving}
              style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: saving ? 'var(--text-subtle)' : 'var(--accent)', color: 'var(--text-on-accent)', fontSize: 12, fontWeight: 600, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit' }}
            >
              {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add network'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ConfirmDeleteModal({ network, onClose, onConfirm }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{ background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 360, boxShadow: 'var(--shadow-lg)', padding: 24 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 8 }}>Remove farmer network</div>
        <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 20 }}>
          Remove <strong>{network.name}</strong> and its contact details? This cannot be undone.
        </div>
        {error && <div style={{ fontSize: 12, color: 'var(--danger)', padding: '8px 10px', background: 'var(--danger-tint)', borderRadius: 6, marginBottom: 12 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, fontWeight: 400, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              setError('');
              try { await onConfirm(); onClose(); }
              catch (err) { setError(err.message || 'Failed to remove network'); }
              finally { setDeleting(false); }
            }}
            style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: deleting ? 'var(--text-subtle)' : 'var(--danger)', color: 'var(--text-on-accent)', fontSize: 12, fontWeight: 600, cursor: deleting ? 'default' : 'pointer', fontFamily: 'inherit' }}
          >
            {deleting ? 'Removing…' : 'Remove'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function FarmerNetworksView({ isMobile = false, currentUser = null }) {
  // Farmer coordinators see only their own networks (the server scopes the
  // list) and can't add, delete or rename networks.
  const isCoordinatorView = currentUser?.role === 'coordinator';
  const canManageNetworks = !isCoordinatorView;
  const [networks, setNetworks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [cropFilter, setCropFilter] = useState('');
  const [search, setSearch] = useState('');
  const [formNetwork, setFormNetwork] = useState(null); // null = closed, {} = add, network = edit
  const [deleteNetwork, setDeleteNetwork] = useState(null);
  const [membersNetworkId, setMembersNetworkId] = useState(null);
  const membersNetwork = networks.find(n => n._id === membersNetworkId) || null;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await networksApi.listNetworks({ limit: 500 });
      setNetworks(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Failed to load farmer networks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (body) => {
    if (formNetwork?._id) await networksApi.updateNetwork(formNetwork._id, body);
    else await networksApi.createNetwork(body);
    await load();
  };

  // Member endpoints return the whole updated network; swap it into the list.
  const handleNetworkChanged = (updated) => {
    setNetworks(prev => prev.map(n => (n._id === updated._id ? updated : n)));
  };

  const handleDelete = async (id) => {
    await networksApi.deleteNetwork(id);
    setNetworks(prev => prev.filter(n => n._id !== id));
  };

  const matchesFilter = useCallback((n, key) => {
    if (key === 'soon') {
      return (n.crops || []).some(c => {
        const d = daysUntil(c.readyDate);
        return d !== null && d >= 0 && d <= SOON_DAYS;
      });
    }
    if (key === 'undated') return (n.crops || []).some(c => !c.readyDate) || !n.crops?.length;
    return true;
  }, []);

  const cropOptions = useMemo(() => {
    const byLower = new Map();
    networks.forEach(n => (n.crops || []).forEach(c => {
      const k = c.crop.toLowerCase();
      if (!byLower.has(k)) byLower.set(k, c.crop);
    }));
    return [...byLower.values()].sort((a, b) => a.localeCompare(b));
  }, [networks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return networks
      .filter(n => matchesFilter(n, filter))
      .filter(n => !cropFilter || (n.crops || []).some(c => c.crop.toLowerCase() === cropFilter.toLowerCase()))
      .filter(n => !q
        || n.name.toLowerCase().includes(q)
        || n.location.toLowerCase().includes(q)
        || n.contact?.name?.toLowerCase().includes(q)
        || n.contact?.phoneE164?.includes(q)
        || (n.members || []).some(m =>
          m.name.toLowerCase().includes(q)
          || m.phoneE164?.includes(q)
          || m.village?.toLowerCase().includes(q))
        || (n.crops || []).some(c => c.crop.toLowerCase().includes(q)))
      .sort((a, b) => {
        // Soonest upcoming harvest first; networks with nothing upcoming last.
        const na = nextHarvest(a)?.days ?? Infinity;
        const nb = nextHarvest(b)?.days ?? Infinity;
        if (na !== nb) return na - nb;
        return a.name.localeCompare(b.name);
      });
  }, [networks, filter, cropFilter, search, matchesFilter]);

  const counts = useMemo(() => Object.fromEntries(
    FILTERS.map(f => [f.key, networks.filter(n => matchesFilter(n, f.key)).length]),
  ), [networks, matchesFilter]);

  const hasQuery = search || cropFilter || filter !== 'all';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg)', fontFamily: 'inherit' }}>
      <header className="page-head">
        <div className="page-head-row">
          <div>
            <h1 className="page-title">{isCoordinatorView ? 'Your farmer networks' : 'Farmer networks'}</h1>
            <p className="page-lede">{isCoordinatorView
                ? 'Keep your groups’ farmers, crops and harvest dates up to date.'
                : 'Farmer groups, the crops they grow, when each harvest is due, and who to call.'}</p>
          </div>
          {canManageNetworks && (
            <button type="button" onClick={() => setFormNetwork({})} className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a network
            </button>
          )}
        </div>

        <div className="seg-tabs" role="tablist" aria-label="Filter">
          {FILTERS.map(item => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={`seg-tab${filter === item.key ? ' is-active' : ''}`}
            >
              {item.label}
              <span className="seg-tab-count">{counts[item.key] ?? 0}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Search + crop filter */}
      <div style={{ padding: isMobile ? '0 16px 12px' : '0 28px 16px', flexShrink: 0, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
          <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: 'var(--text-subtle)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search networks, farmers, contacts, crops…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{
              width: '100%', paddingLeft: 30, paddingRight: 10, paddingTop: 7, paddingBottom: 7,
              border: '1px solid var(--line-field)', borderRadius: 6, fontSize: 14, minHeight: 40,
              fontFamily: 'inherit', background: 'var(--bg)', color: 'var(--text)', boxSizing: 'border-box',
            }}
          />
        </div>
        <select
          value={cropFilter}
          onChange={e => setCropFilter(e.target.value)}
          aria-label="Filter by crop"
          style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 7, fontSize: 12, fontFamily: 'inherit', background: 'var(--bg)', color: 'var(--text)', cursor: 'pointer' }}
        >
          <option value="">All crops</option>
          {cropOptions.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {/* List */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, color: 'var(--text-subtle)', gap: 10 }}>
            <div style={{ width: 18, height: 18, border: '2px solid var(--line)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
            <span style={{ fontSize: 12 }}>Loading farmer networks…</span>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          </div>
        ) : error ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--danger)', fontSize: 12 }}>{error}</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <Network size={32} style={{ color: 'var(--line)', display: 'block', margin: '0 auto 12px' }} />
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
              {hasQuery ? 'No networks match' : isCoordinatorView ? 'No networks linked to you yet' : 'No farmer networks yet'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
              {hasQuery
                ? 'Try a different search or filter'
                : isCoordinatorView
                  ? 'Ask the Agribridge team to add your phone number to your farmer network.'
                  : 'Add a farmer group to start tracking harvests and contacts'}
            </div>
          </div>
        ) : (
          <>
            {!isMobile && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 20px', borderBottom: '1px solid var(--surface-sunk)', fontSize: 12, color: 'var(--text-subtle)' }}>
                <Calendar className="h-3 w-3" />
                Sorted by next harvest. Blue dates are ready within 14 days, green within {SOON_DAYS} days, grey ones are ready now.
              </div>
            )}
            {filtered.map(n => (
              <NetworkRow
                key={n._id}
                network={n}
                isMobile={isMobile}
                onEdit={setFormNetwork}
                canManageNetworks={canManageNetworks}
                canConfirm={currentUser?.role === 'admin' || currentUser?.role === 'staff'}
                onManageMembers={n => setMembersNetworkId(n._id)}
                onDelete={setDeleteNetwork}
              />
            ))}
          </>
        )}
      </div>

      {formNetwork && (
        <NetworkFormModal
          network={formNetwork._id ? formNetwork : null}
          restricted={isCoordinatorView}
          onClose={() => setFormNetwork(null)}
          onSave={handleSave}
        />
      )}
      {membersNetwork && (
        <MembersModal
          network={membersNetwork}
          currentUser={currentUser}
          onClose={() => setMembersNetworkId(null)}
          onChanged={handleNetworkChanged}
        />
      )}
      {deleteNetwork && (
        <ConfirmDeleteModal
          network={deleteNetwork}
          onClose={() => setDeleteNetwork(null)}
          onConfirm={() => handleDelete(deleteNetwork._id)}
        />
      )}
    </div>
  );
}
