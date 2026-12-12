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
  id,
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

  return (
    <div className={`phone-input${isSm ? ' is-sm' : ''}${hasError ? ' has-error' : ''}${disabled ? ' is-disabled' : ''}`}>
      <span className="phone-input-cc" aria-hidden="true">{cc}</span>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        aria-invalid={hasError || undefined}
        aria-label={id ? undefined : `Phone number after ${cc}`}
        onFocus={onFocus}
        onBlur={onBlur}
      />
    </div>
  );
}
