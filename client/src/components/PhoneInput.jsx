import { splitE164 } from '../lib/phone.js';

// Composite phone input for auth-style flows: a fixed country code prefix
// badge on the left, and a bare local-digits input on the right. Emits the
// full E.164 value on change; strips non-digits from user input.
//
// Uganda-only for now — the prefix badge is display-only and can't be
// swapped by the user. The `cc` prop lets us change the default without
// touching call sites, and swapping the badge for a real Select later
// won't need any consumer changes.
export default function PhoneInput({
  value,
  onChange,
  cc = '+256',
  placeholder = '700 000 000',
  disabled = false,
  hasError = false,
  autoComplete = 'tel',
  size = 'md',           // 'sm' matches UsersView, 'md' matches AuthScreen
  onFocus,
  onBlur,
}) {
  const { local } = splitE164(value, cc);
  const setLocal = (raw) => {
    // Strip non-digits, then any trunk zero the user habitually types even
    // though the country code badge already covers it (0700… → 700…).
    const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
    onChange(digits ? cc + digits : '');
  };

  const isSm = size === 'sm';
  const inputPadding = isSm ? '8px 10px' : '9px 12px';
  const inputFont = isSm ? 12 : 14;
  const badgeFont = isSm ? 11 : 13;
  const radius = isSm ? 6 : 8;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'stretch',
        border: `1px solid ${hasError ? '#dc2626' : '#e5e7eb'}`,
        borderRadius: radius,
        background: '#fff',
        overflow: 'hidden',
        transition: 'border-color 0.15s',
        boxSizing: 'border-box',
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: isSm ? '0 8px' : '0 12px',
          background: '#f9fafb',
          color: '#374151',
          fontFamily: 'var(--font-mono, inherit)',
          fontSize: badgeFont,
          fontWeight: 600,
          letterSpacing: '0.01em',
          borderRight: '1px solid #e5e7eb',
          whiteSpace: 'nowrap',
        }}
      >
        {cc}
      </span>
      <input
        type="tel"
        inputMode="numeric"
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        onFocus={onFocus}
        onBlur={onBlur}
        style={{
          flex: 1,
          minWidth: 0,
          border: 'none',
          outline: 'none',
          padding: inputPadding,
          fontSize: inputFont,
          fontFamily: 'inherit',
          color: '#111827',
          background: 'transparent',
        }}
      />
    </div>
  );
}
