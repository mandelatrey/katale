export default function FilterPills({ options, value, onChange }) {
  const pillStyle = (active) => ({
    padding: '4px 12px',
    borderRadius: 6,
    fontSize: 12,
    fontWeight: 400,
    cursor: 'pointer',
    fontFamily: 'inherit',
    border: active ? '1px solid rgba(26,107,48,0.3)' : '1px solid var(--line)',
    backgroundColor: active ? 'var(--accent-tint)' : 'var(--surface)',
    color: active ? 'var(--ink)' : 'var(--text-muted)',
    transition: 'background-color 160ms cubic-bezier(0.2, 0, 0, 1), border-color 160ms cubic-bezier(0.2, 0, 0, 1), color 160ms cubic-bezier(0.2, 0, 0, 1)',
  });

  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {options.map(opt => (
        <button
          key={opt.value}
          style={pillStyle(value === opt.value)}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
