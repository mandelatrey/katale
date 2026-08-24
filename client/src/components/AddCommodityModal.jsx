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
    width: '100%', padding: '8px 10px', border: '1px solid #e5e7eb',
    borderRadius: 6, fontSize: 11, fontFamily: 'inherit', outline: 'none',
    color: '#111827', background: '#fff', boxSizing: 'border-box',
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent
        className="sm:max-w-[400px] p-0 gap-0 overflow-hidden"
        style={{ background: '#f4faf5' }}
      >
        <div style={{ padding: '18px 20px 14px', borderBottom: '1px solid #e0ecdf' }}>
          <DialogTitle style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.015em', color: '#0d3b1a' }}>
            Add Commodity
          </DialogTitle>
          <DialogDescription style={{ fontSize: 11, color: '#4b6b53', marginTop: 2 }}>
            Add a new commodity to the platform
          </DialogDescription>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ fontSize: 11, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Commodity Name</label>
            <input
              style={inputStyle}
              autoFocus
              required
              placeholder="e.g. Cocoa"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
              A stable identifier (e.g. <span style={{ fontFamily: 'var(--font-mono)' }}>cocoa</span>) will be generated automatically.
            </div>
          </div>

          {error && (
            <div style={{ fontSize: 11, color: '#dc2626', padding: '8px 10px', background: '#fee2e2', borderRadius: 6 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={onClose}
              style={{ padding: '8px 16px', border: '1px solid #e5e7eb', borderRadius: 6, background: '#fff', fontSize: 12, fontWeight: 500, cursor: 'pointer', color: '#374151', fontFamily: 'inherit' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: saving ? '#9ca3af' : '#1f8a3e', color: '#fff', fontSize: 12, fontWeight: 600, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit' }}
            >
              {saving ? 'Adding…' : 'Add Commodity'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
