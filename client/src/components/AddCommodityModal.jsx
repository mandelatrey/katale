import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';

export default function AddCommodityModal({ onClose, onSave }) {
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const trimmed = label.trim();
    if (!trimmed) {
      setError('Please enter a commodity name');
      return;
    }
    setSaving(true);
    try {
      await onSave({ label: trimmed });
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to add commodity');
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
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent
        className="sm:max-w-[400px] p-0 gap-0 overflow-hidden"
        style={{ background: 'var(--green-50)' }}
      >
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid var(--line-soft)' }}>
          <DialogTitle style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.015em', color: 'var(--ink)' }}>
            Add Commodity
          </DialogTitle>
          <DialogDescription style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
            Add a new commodity to the platform
          </DialogDescription>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Commodity Name</label>
            <input
              style={inputStyle}
              autoFocus
              required
              placeholder="e.g. Cocoa"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginTop: 4 }}>
              A stable identifier (e.g. <span style={{ fontFamily: 'var(--font-mono)' }}>cocoa</span>) will be generated automatically.
            </div>
          </div>

          {error && (
            <div style={{ fontSize: 12, color: 'var(--danger)', padding: '8px 10px', background: 'var(--danger-tint)', borderRadius: 6 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={onClose}
              style={{ padding: '8px 16px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, fontWeight: 400, cursor: 'pointer', color: 'var(--text-muted)', fontFamily: 'inherit' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: saving ? 'var(--text-subtle)' : 'var(--accent)', color: 'var(--text-on-accent)', fontSize: 12, fontWeight: 600, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit' }}
            >
              {saving ? 'Adding…' : 'Add commodity'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
