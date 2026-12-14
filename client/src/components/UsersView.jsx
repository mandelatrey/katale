import { useState, useEffect, useCallback } from 'react';
import { Users, Plus, Trash2, Pencil, X, Check, ChevronDown, ChevronRight, Phone } from './Icons';

function EyeIcon({ open }) {
  return open ? (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
    </svg>
  ) : (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  );
}
import * as usersApi from '../api/users.js';
import PhoneInput from './PhoneInput.jsx';
import { setPermission } from '../lib/permissions.js';

const ROLE_LABELS = {
  admin:   { label: 'Admin',       color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  staff:   { label: 'Team member', color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  farmer:  { label: 'Farmer',      color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  broker:  { label: 'Broker',      color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
  coordinator: { label: 'Farmer coordinator', color: 'var(--text-muted)', bg: 'var(--surface-sunk)' },
};

const CATEGORIES = [
  { key: 'all',     label: 'Everyone' },
  { key: 'admin',   label: 'Admins'       },
  { key: 'staff',   label: 'Team members' },
  { key: 'farmer',  label: 'Farmers'      },
  { key: 'broker',  label: 'Brokers'      },
  { key: 'coordinator', label: 'Farmer coordinators' },
];

// A team member's switches, one row per section. View lets them see the
// section; Change lets them add, edit and delete in it, and turns View on
// with it. The server enforces the same rules (server/lib/permissions.js).
const PERMISSION_SECTIONS = [
  { label: 'Transactions', view: 'canViewTransactions', change: 'canManageTransactions', changeHint: 'Record, edit and delete trades, on the web and on WhatsApp' },
  { label: 'Payments',     view: 'canViewPayments',     change: 'canManagePayments',     changeHint: 'Update payment status' },
  { label: 'Commodities',  view: 'canViewCommodities',  change: 'canManageCommodities',  changeHint: 'Add and edit commodities' },
  { label: 'Reports',      view: 'canViewReports' },
  { label: 'Statements',   view: 'canViewStatements' },
];
const OTHER_PERMISSIONS = [
  { key: 'canAddUsers', label: 'Add users' },
];

const DEFAULT_STAFF_PERMISSIONS = {
  canViewCommodities: true,
  canViewTransactions: false, canManageTransactions: false,
  canViewPayments: false, canManagePayments: false,
  canViewReports: false, canViewStatements: false,
  canAddUsers: false, canManageCommodities: false,
};

function RoleBadge({ role }) {
  const cfg = ROLE_LABELS[role] || { label: role, color: 'var(--text-subtle)', bg: 'var(--surface-sunk)' };
  return (
    <span style={{
      fontSize: 12, fontWeight: 600,
      color: cfg.color, background: cfg.bg,
      padding: '2px 7px', borderRadius: 4, textTransform: 'capitalize',
    }}>
      {cfg.label}
    </span>
  );
}

function Avatar({ name, size = 32 }) {
  const initials = name
    ? name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()
    : '?';
  return (
    <div style={{
      width: size, height: size, borderRadius: 8, flexShrink: 0,
      background: 'var(--accent)', color: 'var(--text-on-accent)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.35, fontWeight: 600,
    }}>
      {initials}
    </div>
  );
}

function PermissionToggle({ label, checked, onChange, disabled, showLabel = true, title }) {
  return (
    <label title={title} style={{
      display: 'inline-flex', alignItems: 'center', gap: 8, cursor: disabled ? 'default' : 'pointer',
      opacity: disabled ? 0.5 : 1,
    }}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={showLabel ? undefined : label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        style={{
          width: 32, height: 18, borderRadius: 9, padding: 0, border: 0,
          background: checked ? 'var(--accent)' : 'var(--line)',
          position: 'relative', cursor: disabled ? 'default' : 'pointer',
          transition: 'background 0.2s ease', flexShrink: 0,
        }}
      >
        <span style={{
          display: 'block', width: 14, height: 14, borderRadius: '50%', background: 'var(--surface)',
          position: 'absolute', top: 2,
          left: checked ? 16 : 2,
          transition: 'left 0.2s ease',
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        }} />
      </button>
      {showLabel && <span style={{ fontSize: 12, color: 'var(--text-muted)', userSelect: 'none' }}>{label}</span>}
    </label>
  );
}

/** View / Change switches per section, plus the switches that aren't per section. */
function PermissionsGrid({ value, onChange, disabled }) {
  const head = { fontSize: 12, fontWeight: 600, color: 'var(--text-subtle)', textAlign: 'center', padding: '0 4px 6px' };
  const cell = { padding: '6px 4px', borderTop: '1px solid var(--line-soft)' };
  return (
    <div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th scope="col" style={{ ...head, textAlign: 'left', paddingLeft: 0 }}>Section</th>
            <th scope="col" style={{ ...head, width: 72 }}>View</th>
            <th scope="col" style={{ ...head, width: 72 }}>Change</th>
          </tr>
        </thead>
        <tbody>
          {PERMISSION_SECTIONS.map(section => (
            <tr key={section.label}>
              <th scope="row" style={{ ...cell, textAlign: 'left', fontSize: 13, fontWeight: 400, color: 'var(--text)', paddingLeft: 0 }}>
                {section.label}
              </th>
              <td style={{ ...cell, textAlign: 'center' }}>
                <PermissionToggle
                  label={`View ${section.label.toLowerCase()}`}
                  showLabel={false}
                  checked={!!value[section.view]}
                  onChange={(val) => onChange(section.view, val)}
                  disabled={disabled}
                />
              </td>
              <td style={{ ...cell, textAlign: 'center' }}>
                {section.change ? (
                  <PermissionToggle
                    label={`Change ${section.label.toLowerCase()}: ${section.changeHint.toLowerCase()}`}
                    title={section.changeHint}
                    showLabel={false}
                    checked={!!value[section.change]}
                    onChange={(val) => onChange(section.change, val)}
                    disabled={disabled}
                  />
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-subtle)' }} title="This section is read-only">View only</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line-soft)' }}>
        {OTHER_PERMISSIONS.map(p => (
          <PermissionToggle
            key={p.key}
            label={p.label}
            checked={!!value[p.key]}
            onChange={(val) => onChange(p.key, val)}
            disabled={disabled}
          />
        ))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 8 }}>
        Change lets them add, edit and delete. Turning it on also turns on View.
      </div>
    </div>
  );
}

function UserRow({ user, isAdmin, onDelete, onUpdatePermissions, onEdit }) {
  const [expanded, setExpanded] = useState(false);
  const [perms, setPerms] = useState(user.permissions || {});
  const [saving, setSaving] = useState(false);

  const [saveError, setSaveError] = useState('');

  const handlePermChange = useCallback(async (key, val) => {
    if (!isAdmin) return;
    const previous = perms;
    const next = setPermission(perms, key, val);
    setPerms(next);
    setSaving(true);
    setSaveError('');
    try {
      await onUpdatePermissions(user._id, next);
    } catch (err) {
      // Put the switches back so they show what is actually saved.
      setPerms(previous);
      setSaveError(err.message || 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }, [perms, user._id, onUpdatePermissions, isAdmin]);

  return (
    <div style={{
      borderBottom: '1px solid var(--surface-sunk)',
      transition: 'background 0.1s ease',
    }}>
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 20px', cursor: 'default',
        }}
        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
      >
        <Avatar name={user.name} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{user.name}</span>
            <RoleBadge role={user.role} />
            {user.blocked ? (
              <span title="Blocked by the team: the WhatsApp bot ignores them and they can't log in" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-on-accent)', background: 'var(--danger)', padding: '1px 6px', borderRadius: 3 }}>
                Blocked
              </span>
            ) : !user.active && (
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--danger)', background: 'var(--danger-tint)', padding: '1px 5px', borderRadius: 3 }}>
                Inactive
              </span>
            )}
            {user.signupChannel === 'whatsapp' && (
              <span title="Signed up on their own through the WhatsApp bot" style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-muted)', background: 'var(--surface-sunk)', padding: '1px 6px', borderRadius: 3 }}>
                Joined on WhatsApp
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
            <Phone className="h-3 w-3" style={{ color: 'var(--text-subtle)' }} />
            <span style={{ fontSize: 12, color: 'var(--text-subtle)', fontFamily: 'var(--font-mono)' }}>{user.phoneE164}</span>
            {user.location && (
              <span style={{ fontSize: 12, color: 'var(--text-subtle)' }}>, {user.location}</span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {user.role === 'staff' && isAdmin && (
            <button
              onClick={() => setExpanded(v => !v)}
              title="Manage permissions"
              style={{
                display: 'flex', alignItems: 'center', gap: 4,
                padding: '4px 8px', borderRadius: 6,
                border: '1px solid var(--line)', background: 'var(--surface)',
                fontSize: 12, fontWeight: 400, color: 'var(--text-muted)', cursor: 'pointer',
              }}
            >
              Permissions
              {expanded
                ? <ChevronDown className="h-3 w-3" />
                : <ChevronRight className="h-3 w-3" />
              }
            </button>
          )}
          {isAdmin && (
            <>
              <button
                onClick={() => onEdit(user)}
                title="Edit user"
                style={{
                  width: 28, height: 28, borderRadius: 6,
                  border: '1px solid var(--line)', background: 'var(--surface)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', color: 'var(--text-subtle)',
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.color = 'var(--accent)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--line)'; e.currentTarget.style.color = 'var(--text-subtle)'; }}
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                onClick={() => onDelete(user)}
                title="Remove user"
                style={{
                  width: 28, height: 28, borderRadius: 6,
                  border: '1px solid var(--line)', background: 'var(--surface)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', color: 'var(--text-subtle)',
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--danger)'; e.currentTarget.style.color = 'var(--danger)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--line)'; e.currentTarget.style.color = 'var(--text-subtle)'; }}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Permissions panel — staff only */}
      {expanded && user.role === 'staff' && (
        <div style={{
          margin: '0 20px 12px',
          padding: '12px 16px',
          background: 'var(--bg)',
          borderRadius: 8,
          border: '1px solid var(--line-soft)',
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-subtle)', marginBottom: 10 }} aria-live="polite">
            Permissions {saving && <span style={{ color: 'var(--text-subtle)', fontWeight: 400 }}>(saving…)</span>}
            {saveError && <span style={{ color: 'var(--danger)', fontWeight: 400 }}> {saveError}</span>}
          </div>
          <div style={{ maxWidth: 420 }}>
            <PermissionsGrid value={perms} onChange={handlePermChange} disabled={!isAdmin} />
          </div>
        </div>
      )}
    </div>
  );
}

function AddUserModal({ onClose, onSave, defaultRole }) {
  const [form, setForm] = useState({
    name: '', phoneE164: '', role: defaultRole || 'farmer', password: '',
    permissions: DEFAULT_STAFF_PERMISSIONS,
  });
  const [revealPassword, setRevealPassword] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const needsPassword = form.role === 'admin' || form.role === 'staff';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        phoneE164: form.phoneE164.trim(),
        role: form.role,
      };
      if (needsPassword) body.password = form.password;
      if (form.role === 'staff') body.permissions = form.permissions;
      await onSave(body);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    width: '100%', minHeight: 40, padding: '8px 10px', border: '1px solid var(--line-field)',
    borderRadius: 6, fontSize: 14, fontFamily: 'inherit',
    color: 'var(--text)', background: 'var(--surface)', boxSizing: 'border-box',
  };
  const labelStyle = { fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 4 };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(0,0,0,0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
      }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 460,
        boxShadow: 'var(--shadow-lg)',
        display: 'flex', flexDirection: 'column', maxHeight: '90vh', overflow: 'hidden',
      }}>
        {/* Header */}
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--surface-sunk)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Add User</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 1 }}>Add a new user to the platform</div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-subtle)', display: 'flex' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={labelStyle}>Full Name</label>
            <input
              style={inputStyle} required
              placeholder="e.g. John Kagaba"
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div>
            <label style={labelStyle}>Phone</label>
            <PhoneInput
              size="sm"
              value={form.phoneE164}
              onChange={(v) => setForm(f => ({ ...f, phoneE164: v }))}
            />
          </div>
          <div>
            <label style={labelStyle}>Role</label>
            <select
              style={{ ...inputStyle, cursor: 'pointer' }}
              value={form.role}
              onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
            >
              <option value="admin">Admin — full access</option>
              <option value="staff">Team Member — limited access</option>
              <option value="farmer">Farmer</option>
              <option value="broker">Broker</option>
              <option value="coordinator">Farmer Coordinator — manages their farmer networks</option>
            </select>
            {form.role === 'coordinator' && (
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 4 }}>
                Signs in with a WhatsApp code. They see the farmer networks where this phone number is the contact person or one of the farmers.
              </div>
            )}
          </div>

          {needsPassword && (
            <div>
              <label style={labelStyle}>Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={revealPassword ? 'text' : 'password'}
                  style={{ ...inputStyle, paddingRight: 36 }} required
                  placeholder="Min. 8 characters"
                  minLength={8}
                  value={form.password}
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                />
                <button
                  type="button"
                  onClick={() => setRevealPassword(v => !v)}
                  tabIndex={-1}
                  style={{
                    position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--text-subtle)', display: 'flex', alignItems: 'center', padding: 2,
                    transition: 'color 0.15s',
                  }}
                  onMouseEnter={e => e.currentTarget.style.color = 'var(--text-muted)'}
                  onMouseLeave={e => e.currentTarget.style.color = 'var(--text-subtle)'}
                >
                  <EyeIcon open={revealPassword} />
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 4 }}>
                This user will log in with their phone number and this password.
              </div>
            </div>
          )}

          {form.role === 'staff' && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>Initial Permissions</div>
              <div style={{ padding: '10px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--line-soft)' }}>
                <PermissionsGrid
                  value={form.permissions}
                  onChange={(key, val) => setForm(f => ({ ...f, permissions: setPermission(f.permissions, key, val) }))}
                />
              </div>
            </div>
          )}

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
              {saving ? 'Adding…' : 'Add User'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// The toggle sits inside a <label>, so clicking the text flips it too.
function Switch({ on, onToggle, color = 'var(--accent)', label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onToggle}
      style={{ width: 32, height: 18, padding: 0, border: 0, borderRadius: 9, background: on ? color : 'var(--line-field)', position: 'relative', cursor: 'pointer', transition: 'background var(--dur-fast) var(--ease)', flexShrink: 0 }}
    >
      <span style={{ display: 'block', width: 14, height: 14, borderRadius: '50%', background: 'var(--surface)', position: 'absolute', top: 2, left: on ? 16 : 2, transition: 'left var(--dur-fast) var(--ease)', boxShadow: 'var(--shadow-sm)' }} />
    </button>
  );
}

function EditUserModal({ user, currentUser, onClose, onSave }) {
  const [form, setForm] = useState({ name: user.name, active: user.active, blocked: !!user.blocked });
  const isSelf = currentUser?._id === user._id || currentUser?.id === user._id;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onSave(user._id, { name: form.name.trim(), active: form.active, blocked: form.blocked });
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    width: '100%', minHeight: 40, padding: '8px 10px', border: '1px solid var(--line-field)',
    borderRadius: 6, fontSize: 14, fontFamily: 'inherit',
    color: 'var(--text)', background: 'var(--surface)', boxSizing: 'border-box',
  };

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{ background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 380, boxShadow: 'var(--shadow-lg)' }}>
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--surface-sunk)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Edit User</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-subtle)' }}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Full Name</label>
            <input
              style={inputStyle} required
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <Switch label="Account active" on={form.active} onToggle={() => setForm(f => ({ ...f, active: !f.active }))} />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Account active</span>
          </label>
          {!isSelf && (
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <Switch label="Blocked" on={form.blocked} color="var(--danger)" onToggle={() => setForm(f => ({ ...f, blocked: !f.blocked }))} />
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Blocked</span>
              </label>
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 4, marginLeft: 40, lineHeight: 1.5 }}>
                The WhatsApp bot ignores a blocked user and they can’t log in. Unlike STOP, they can’t undo it themselves.
              </div>
            </div>
          )}
          {error && <div style={{ fontSize: 12, color: 'var(--danger)', padding: '8px 10px', background: 'var(--danger-tint)', borderRadius: 6 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={{ padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, fontWeight: 400, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button type="submit" disabled={saving} style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: saving ? 'var(--text-subtle)' : 'var(--accent)', color: 'var(--text-on-accent)', fontSize: 12, fontWeight: 600, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit' }}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ConfirmDeleteModal({ user, onClose, onConfirm }) {
  const [deleting, setDeleting] = useState(false);
  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{ background: 'var(--surface)', borderRadius: 12, width: '100%', maxWidth: 360, boxShadow: 'var(--shadow-lg)', padding: 24 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 8 }}>Remove User</div>
        <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 20 }}>
          Are you sure you want to remove <strong>{user.name}</strong> from the platform? This cannot be undone.
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, fontWeight: 400, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try { await onConfirm(); onClose(); } finally { setDeleting(false); }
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

export default function UsersView({ currentUser }) {
  const isAdmin = currentUser?.role === 'admin';
  const [activeCategory, setActiveCategory] = useState('all');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [deleteUser, setDeleteUser] = useState(null);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await usersApi.listUsers({});
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async (body) => {
    await usersApi.createUser(body);
    await load();
  };

  const handleEdit = async (id, body) => {
    await usersApi.updateUser(id, body);
    await load();
  };

  const handleDelete = async (id) => {
    await usersApi.deleteUser(id);
    await load();
  };

  const handleUpdatePermissions = async (id, permissions) => {
    await usersApi.updateUser(id, { permissions });
    setUsers(prev => prev.map(u => u._id === id ? { ...u, permissions } : u));
  };

  const filtered = users.filter(u => {
    const matchesCategory = activeCategory === 'all' || u.role === activeCategory;
    const q = search.toLowerCase();
    const matchesSearch = !search || u.name.toLowerCase().includes(q) || u.phoneE164.includes(q);
    return matchesCategory && matchesSearch;
  });

  const counts = {};
  CATEGORIES.forEach(c => {
    counts[c.key] = c.key === 'all' ? users.length : users.filter(u => u.role === c.key).length;
  });

  const defaultRole = activeCategory !== 'all' ? activeCategory : 'farmer';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg)', fontFamily: 'inherit' }}>
      <header className="page-head">
        <div className="page-head-row">
          <div>
            <h1 className="page-title">Users</h1>
            <p className="page-lede">People who can log in, and what each of them can do.</p>
          </div>
          {isAdmin && (
            <button type="button" onClick={() => setShowAddModal(true)} className="btn-primary">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a user
            </button>
          )}
        </div>

        <div className="seg-tabs" role="tablist" aria-label="Filter">
          {CATEGORIES.map(item => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={activeCategory === item.key}
              onClick={() => setActiveCategory(item.key)}
              className={`seg-tab${activeCategory === item.key ? ' is-active' : ''}`}
            >
              {item.label}
              <span className="seg-tab-count">{counts[item.key] ?? 0}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Search */}
      <div style={{ padding: '0 28px 16px', flexShrink: 0 }}>
        <div style={{ position: 'relative', maxWidth: 320 }}>
          <svg style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', width: 13, height: 13, color: 'var(--text-subtle)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            placeholder="Search by name or phone…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{
              width: '100%', paddingLeft: 30, paddingRight: 10, paddingTop: 7, paddingBottom: 7,
              border: '1px solid var(--line-field)', borderRadius: 6, fontSize: 14, minHeight: 40,
              fontFamily: 'inherit', background: 'var(--bg)', color: 'var(--text)', boxSizing: 'border-box',
            }}
          />
        </div>
      </div>

      {/* User list */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, color: 'var(--text-subtle)', gap: 10 }}>
            <div style={{ width: 18, height: 18, border: '2px solid var(--line)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
            <span style={{ fontSize: 12 }}>Loading users…</span>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          </div>
        ) : error ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--danger)', fontSize: 12 }}>{error}</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <Users className="h-8 w-8" style={{ color: 'var(--line)', margin: '0 auto 12px' }} />
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>No users found</div>
            <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
              {search ? 'Try a different search term' : isAdmin ? 'Add a user to get started' : 'No users in this category yet'}
            </div>
          </div>
        ) : (
          filtered.map(u => (
            <UserRow
              key={u._id}
              user={u}
              isAdmin={isAdmin}
              onDelete={setDeleteUser}
              onEdit={setEditUser}
              onUpdatePermissions={handleUpdatePermissions}
            />
          ))
        )}
      </div>

      {/* Modals */}
      {showAddModal && (
        <AddUserModal
          defaultRole={defaultRole}
          onClose={() => setShowAddModal(false)}
          onSave={handleAdd}
        />
      )}
      {editUser && (
        <EditUserModal
          user={editUser}
          currentUser={currentUser}
          onClose={() => setEditUser(null)}
          onSave={handleEdit}
        />
      )}
      {deleteUser && (
        <ConfirmDeleteModal
          user={deleteUser}
          onClose={() => setDeleteUser(null)}
          onConfirm={() => handleDelete(deleteUser._id)}
        />
      )}
    </div>
  );
}
