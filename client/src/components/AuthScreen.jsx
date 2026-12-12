import { useState, useEffect, useRef, useId } from "react";
import { Link } from "react-router-dom";
import PhoneInput from "./PhoneInput.jsx";

const PHONE_RE = /^\+[1-9]\d{7,14}$/;

// TEMPORARY — WhatsApp OTP is paused while Twilio reviews our business
// profile. When true: hides the "WhatsApp code" method inside Log in and
// swaps the Sign up form for a "paused" notice. Flip to `false` alongside
// the matching constant in server/routes/auth.js once approval lands.
const OTP_DISABLED = true;

// Exact copy the user agrees to when ticking the alerts checkbox at signup.
// Stored verbatim on User.messagingConsent.copy so we can prove what was shown
// if Meta ever audits the sender.
const ALERTS_CONSENT_COPY =
  "Send me price updates, market alerts, and daily digests on WhatsApp from Agribridge. I can reply STOP anytime to unsubscribe.";

// Small fine-print notice shown wherever we send a WhatsApp OTP. Transactional
// codes are covered by implied consent (Meta OTP policy) — this text just makes
// the terms visible to the user.
function OtpConsentNotice() {
  return (
    <p className="auth-fine">
      By continuing, you agree to receive a one-time verification code on
      WhatsApp from Agribridge. Standard message rates may apply. See our{" "}
      <a href="#" className="auth-inline-link">Terms</a>
      {" "}and{" "}
      <a href="#" className="auth-inline-link">Privacy Policy</a>.
    </p>
  );
}

function EyeIcon({ open }) {
  return open ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  );
}

function Field({ label, type = "text", value, onChange, placeholder, error, autoComplete, inputMode }) {
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  const id = useId();
  return (
    <div className="auth-field">
      <label htmlFor={id} className="auth-label">{label}</label>
      <div style={{ position: "relative" }}>
        <input
          id={id}
          type={isPassword && revealed ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className={`auth-input${isPassword ? " has-toggle" : ""}`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed(v => !v)}
            className="auth-reveal"
            aria-label={revealed ? "Hide password" : "Show password"}
            aria-pressed={revealed}
          >
            <EyeIcon open={revealed} />
          </button>
        )}
      </div>
      {error && <span id={`${id}-err`} className="auth-field-error">{error}</span>}
    </div>
  );
}

function PhoneField({ label, value, onChange, error, autoComplete = "tel" }) {
  const id = useId();
  return (
    <div className="auth-field">
      <label htmlFor={id} className="auth-label">{label}</label>
      <PhoneInput
        id={id}
        value={value}
        onChange={onChange}
        hasError={!!error}
        autoComplete={autoComplete}
      />
      {error && <span className="auth-field-error" role="alert">{error}</span>}
    </div>
  );
}

// Shared OTP entry step. Fires onVerifyStart on mount (opt-in via autoSend)
// then submits the code to onVerifyCheck. On success calls onVerified(response).
function OtpStep({ phone, onVerifyStart, onVerifyCheck, onVerified, onCancel, subtitle, autoSend = true }) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const autoSentRef = useRef(false);

  const sendCode = async () => {
    setError("");
    setStatus("");
    setSending(true);
    try {
      await onVerifyStart(phone);
      setStatus("Code sent. Check WhatsApp.");
    } catch (err) {
      setError(err.message || "Could not send code");
    } finally {
      setSending(false);
    }
  };

  // Auto-send once on mount when the parent requested it.
  useEffect(() => {
    if (autoSend && !autoSentRef.current) {
      autoSentRef.current = true;
      sendCode();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    if (!/^\d{4,10}$/.test(code.trim())) {
      setError("Enter the digits from the WhatsApp message");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const res = await onVerifyCheck(phone, code.trim());
      onVerified(res);
    } catch (err) {
      setError(err.message || "Invalid or expired code");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <p className="auth-body">
        {subtitle || "We sent a code to your WhatsApp."}{" "}
        <span className="figure" style={{ color: "var(--text)" }}>{phone}</span>
      </p>
      <Field
        label="WhatsApp code"
        type="text"
        value={code}
        onChange={setCode}
        placeholder="6-digit code"
        inputMode="numeric"
        error={error && !status ? error : undefined}
        autoComplete="one-time-code"
      />
      {status && !error && (
        <p className="auth-status" role="status">{status}</p>
      )}
      {error && (
        <div className="auth-alert" role="alert">
          {error}
        </div>
      )}
      <button
        type="submit"
        disabled={submitting}
        aria-busy={submitting}
        className="auth-btn"
      >
        {submitting ? "Verifying…" : "Verify"}
      </button>
      <div className="auth-row-split">
        <button
          type="button"
          onClick={sendCode}
          disabled={sending}
          className="auth-text-btn"
        >
          {sending ? "Sending…" : "Resend code"}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="auth-text-btn is-quiet"
          >
            Use a different number
          </button>
        )}
      </div>
    </form>
  );
}

function LoginForm({ onLogin, onVerifyStart, onVerifyCheck }) {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState("");
  // When admin/staff hit "Phone not verified", we drop into the OTP step and
  // retry login once the phone is verified.
  const [needsVerify, setNeedsVerify] = useState(false);

  const validate = () => {
    const e = {};
    if (!PHONE_RE.test(phone)) e.phone = "Enter a valid phone number (e.g. +256700000000)";
    if (!password) e.password = "Password is required";
    return e;
  };

  const doLogin = async () => {
    setSubmitting(true);
    try {
      await onLogin(phone, password);
    } catch (err) {
      const msg = err.message || "Invalid credentials";
      if (/not verified/i.test(msg)) {
        setNeedsVerify(true);
      } else {
        setServerError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    if (Object.keys(e).length) { setErrors(e); return; }
    setErrors({});
    setServerError("");
    await doLogin();
  };

  if (needsVerify) {
    return (
      <OtpStep
        phone={phone}
        onVerifyStart={onVerifyStart}
        onVerifyCheck={onVerifyCheck}
        subtitle="Your phone needs to be verified before you can log in."
        onVerified={async () => {
          setNeedsVerify(false);
          await doLogin();
        }}
        onCancel={() => setNeedsVerify(false)}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PhoneField
        label="Phone number"
        value={phone}
        onChange={setPhone}
        error={errors.phone}
      />
      <Field
        label="Password"
        type="password"
        value={password}
        onChange={setPassword}
        placeholder="Enter your password"
        error={errors.password}
        autoComplete="current-password"
      />
      {serverError && (
        <div className="auth-alert" role="alert">
          {serverError}
        </div>
      )}
      <button
        type="submit"
        disabled={submitting}
        aria-busy={submitting}
        className="auth-btn"
      >
        {submitting ? "Logging in…" : "Log in"}
      </button>
    </form>
  );
}

function SignupForm({ onSignup, onVerifyStart, onVerifyCheck }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [alertsOptIn, setAlertsOptIn] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [awaitingOtp, setAwaitingOtp] = useState(false);
  const [serverError, setServerError] = useState("");

  const validate = () => {
    const e = {};
    if (!name.trim()) e.name = "Name is required";
    if (!PHONE_RE.test(phone)) e.phone = "Enter a valid phone number (e.g. +256700000000)";
    return e;
  };

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    if (Object.keys(e).length) { setErrors(e); return; }
    setErrors({});
    setServerError("");
    setSubmitting(true);
    try {
      const messagingConsent = alertsOptIn
        ? { optedIn: true, copy: ALERTS_CONSENT_COPY }
        : { optedIn: false };
      await onSignup(name.trim(), phone, messagingConsent);
      setAwaitingOtp(true);
    } catch (err) {
      setServerError(err.message || "Signup failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (awaitingOtp) {
    return (
      <OtpStep
        phone={phone}
        onVerifyStart={onVerifyStart}
        onVerifyCheck={onVerifyCheck}
        subtitle="Verify your WhatsApp number to activate your farmer account."
        onVerified={() => {
          // For farmer role, verifyCheck returns a token → useAuth logs the user in
          // and App.jsx will re-render into FarmerPortal. Nothing more to do here.
        }}
        onCancel={() => setAwaitingOtp(false)}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Field
        label="Full name"
        value={name}
        onChange={setName}
        placeholder="e.g. Wanyama Joseph"
        error={errors.name}
        autoComplete="name"
      />
      <PhoneField
        label="WhatsApp number"
        value={phone}
        onChange={setPhone}
        error={errors.phone}
      />
      <p className="auth-help">
        This number is how we identify you on WhatsApp. No password needed.
      </p>
      <label className="auth-consent">
        <input
          type="checkbox"
          checked={alertsOptIn}
          onChange={(e) => setAlertsOptIn(e.target.checked)}
        />
        <span>{ALERTS_CONSENT_COPY}</span>
      </label>
      <OtpConsentNotice />
      {serverError && (
        <div className="auth-alert" role="alert">
          {serverError}
        </div>
      )}
      <button
        type="submit"
        disabled={submitting}
        aria-busy={submitting}
        className="auth-btn"
      >
        {submitting ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}

function FarmerLoginForm({ onVerifyStart, onVerifyCheck }) {
  const [phone, setPhone] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [awaitingOtp, setAwaitingOtp] = useState(false);
  const [serverError, setServerError] = useState("");

  const validate = () => {
    const e = {};
    if (!PHONE_RE.test(phone)) e.phone = "Enter a valid phone number (e.g. +256700000000)";
    return e;
  };

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    const e = validate();
    if (Object.keys(e).length) { setErrors(e); return; }
    setErrors({});
    setServerError("");
    setSending(true);
    try {
      await onVerifyStart(phone);
      setAwaitingOtp(true);
    } catch (err) {
      setServerError(err.message || "Could not send code");
    } finally {
      setSending(false);
    }
  };

  if (awaitingOtp) {
    return (
      <OtpStep
        phone={phone}
        onVerifyStart={onVerifyStart}
        onVerifyCheck={onVerifyCheck}
        subtitle="Enter the code we just sent on WhatsApp to log in."
        autoSend={false}
        onVerified={() => {
          // Farmer/broker → token issued → App re-renders into their portal.
        }}
        onCancel={() => setAwaitingOtp(false)}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PhoneField
        label="WhatsApp number"
        value={phone}
        onChange={setPhone}
        error={errors.phone}
      />
      <p className="auth-help">
        We’ll send you a one-time code on WhatsApp. No password needed.
      </p>
      <OtpConsentNotice />
      {serverError && (
        <div className="auth-alert" role="alert">
          {serverError}
        </div>
      )}
      <button
        type="submit"
        disabled={sending}
        aria-busy={sending}
        className="auth-btn"
      >
        {sending ? "Sending code…" : "Send WhatsApp code"}
      </button>
    </form>
  );
}

// Single "Log in" tab that lets the user pick their auth method. Splitting by
// method (not audience) means we never do a server-side phone → role lookup,
// so there's no enumeration oracle. While OTP is paused, we render only the
// password form — no method toggle.
function UnifiedLoginForm({ onLogin, onVerifyStart, onVerifyCheck }) {
  const [method, setMethod] = useState("password");
  if (OTP_DISABLED) {
    return (
      <LoginForm
        onLogin={onLogin}
        onVerifyStart={onVerifyStart}
        onVerifyCheck={onVerifyCheck}
      />
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="auth-method-toggle" role="tablist" aria-label="Log in method">
        {[
          { key: "password", label: "Password" },
          { key: "code",     label: "WhatsApp code" },
        ].map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={method === key}
            onClick={() => setMethod(key)}
            className={`auth-method${method === key ? " active" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      {method === "password" ? (
        <LoginForm
          onLogin={onLogin}
          onVerifyStart={onVerifyStart}
          onVerifyCheck={onVerifyCheck}
        />
      ) : (
        <FarmerLoginForm
          onVerifyStart={onVerifyStart}
          onVerifyCheck={onVerifyCheck}
        />
      )}
    </div>
  );
}

// Shown in place of the Sign up form while OTP is paused. Signup can't be
// completed without a working verification channel, so we surface the pause
// clearly rather than letting the flow dead-end at the OTP step.
function SignupPausedNotice() {
  return (
    <div className="auth-notice" role="status">
      <p className="auth-notice-title">Sign-up is paused for now</p>
      <p className="auth-notice-body">
        New farmer accounts need WhatsApp verification, which is under review.
        If you already have an account, use the Log in tab.
      </p>
    </div>
  );
}

export default function AuthScreen({ onLogin, onSignup, onVerifyStart, onVerifyCheck }) {
  const [tab, setTab] = useState("login");
  const LEDGER = [
    { label: "Prices",   desc: "Maize, beans, coffee, matooke and more, market by market." },
    { label: "Trades",   desc: "Every buy and sell with its weight, unit price and status." },
    { label: "Payments", desc: "Mobile money and bank receipts matched to each trade." },
    { label: "Alerts",   desc: "A daily WhatsApp digest, and a message when a price moves." },
  ];

  return (
    <div className="auth-root">
      {/* ── Left panel — brand ── */}
      <div className="auth-left">
        <div className="auth-left-inner">
          <Link to="/" className="auth-home-link" aria-label="Agribridge home">
            <img
              src="/assets/agribridge-logo-white.svg"
              alt=""
              width="120"
              height="28"
              className="auth-logo"
            />
          </Link>
          <div className="auth-left-body">
            <h1 className="auth-headline">
              Know <span className="auth-ruled">the price</span> before you load the truck.
            </h1>
            <p className="auth-tagline">
              Agribridge keeps the books for Uganda’s produce trade: what each
              market is paying, what you bought and sold, and who has paid.
            </p>
          </div>
          <dl className="auth-ledger">
            {LEDGER.map((item) => (
              <div key={item.label} className="auth-ledger-row">
                <dt>{item.label}</dt>
                <dd>{item.desc}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {/* ── Right panel — form ── */}
      <div className="auth-right">
        {/* Mobile-only logo — the left brand panel is hidden below 640px */}
        <Link to="/" className="auth-logo-mobile" aria-label="Agribridge home" />
        <div className="auth-form-card">
          {/* Tab toggle */}
          <div className="auth-tabs" role="tablist" aria-label="Account">
            {[
              { key: "login",  label: "Log in" },
              { key: "signup", label: "Sign up" },
            ].map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`auth-tab${tab === key ? " active" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Heading */}
          <div className="auth-heading">
            <h2 className="auth-heading-title">
              {tab === "signup" ? "Create a farmer account" : "Log in to Agribridge"}
            </h2>
            <div className="auth-heading-sub">
              {tab === "login" && (OTP_DISABLED
                ? "Use the phone number and password your team gave you."
                : "Pick a method to sign in to Agribridge.")}
              {tab === "signup" && (OTP_DISABLED
                ? "Farmers sign up with a WhatsApp number."
                : "Register your phone to receive WhatsApp updates.")}
            </div>
          </div>

          {/* All forms mounted — grid overlay keeps container height stable */}
          <div style={{ display: "grid" }}>
            {[
              {
                key: "login",
                form: (
                  <UnifiedLoginForm
                    onLogin={onLogin}
                    onVerifyStart={onVerifyStart}
                    onVerifyCheck={onVerifyCheck}
                  />
                ),
                hint: "Staff, admins and brokers log in with a password. Farmers use a WhatsApp code.",
              },
              {
                key: "signup",
                form: OTP_DISABLED ? (
                  <SignupPausedNotice />
                ) : (
                  <SignupForm
                    onSignup={onSignup}
                    onVerifyStart={onVerifyStart}
                    onVerifyCheck={onVerifyCheck}
                  />
                ),
                hint: OTP_DISABLED
                  ? "Sign-ups resume once WhatsApp verification is back online."
                  : "You'll get a one-time code on WhatsApp to finish signup.",
              },
            ].map(({ key, form, hint }) => (
              <div
                key={key}
                style={{
                  gridColumn: 1, gridRow: 1,
                  opacity: tab === key ? 1 : 0,
                  pointerEvents: tab === key ? "auto" : "none",
                  visibility: tab === key ? "visible" : "hidden",
                  transition: "opacity 200ms cubic-bezier(0.2, 0, 0, 1), visibility 200ms",
                  display: "flex", flexDirection: "column",
                }}
              >
                {form}
                <p className="auth-hint">{hint}</p>
              </div>
            ))}
          </div>
        </div>
      </div>


      <style>{`
        .auth-root {
          display: flex;
          width: 100%;
          min-height: 100vh;
          font-family: var(--font);
          color: var(--text);
        }

        /* ── Left panel: flat ink, type does the work. It grows with the
           window (about 45%) so wide screens aren't a narrow strip of ink
           beside a large empty area. ── */
        .auth-left {
          width: 45%;
          min-width: 300px;
          flex-shrink: 0;
          background: var(--ink);
          color: var(--on-ink);
          display: flex;
          flex-direction: column;
          padding: clamp(40px, 4.5vw, 88px) clamp(36px, 4.5vw, 96px);
        }
        .auth-left-inner {
          flex: 1;
          display: flex;
          flex-direction: column;
        }
        .auth-home-link {
          display: inline-block;
          align-self: flex-start;
          margin-bottom: 96px;
          border-radius: var(--radius-sm);
        }
        .auth-logo {
          display: block;
          height: clamp(28px, 2.2vw, 40px);
          width: auto;
          object-fit: contain;
        }
        .auth-left-body { flex: 1; max-width: 560px; }
        .auth-headline {
          font-size: clamp(1.75rem, 2.6vw, 2.25rem);
          font-weight: 600;
          line-height: 1.1;
          letter-spacing: -0.02em;
          margin: 0 0 24px;
          max-width: 14ch;
        }
        /* The ledger rule, on the idea the product exists for. */
        .auth-ruled {
          text-decoration-line: underline;
          text-decoration-style: double;
          text-decoration-color: var(--on-ink-rule);
          text-decoration-thickness: 1px;
          text-underline-offset: 0.2em;
          text-decoration-skip-ink: none;
        }
        .auth-tagline {
          font-size: 1rem;
          line-height: 1.5;
          color: var(--on-ink-muted);
          margin: 0;
          max-width: 38ch;
        }
        .auth-ledger {
          display: grid;
          grid-template-columns: auto 1fr;
          column-gap: 24px;
          row-gap: 12px;
          margin: 48px 0 0;
          font-size: 0.875rem;
          line-height: 1.45;
        }
        .auth-ledger-row { display: contents; }
        .auth-ledger dt { font-weight: 600; color: var(--on-ink); }
        .auth-ledger dd { margin: 0; color: var(--on-ink-muted); }

        /* ── Right panel ── */
        .auth-right {
          flex: 1;
          background: var(--bg);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 48px clamp(24px, 4vw, 80px);
          min-height: 100vh;
        }
        .auth-form-card {
          width: 100%;
          max-width: clamp(400px, 28vw, 480px);
        }

        /* Segmented control: Log in / Sign up */
        .auth-tabs,
        .auth-method-toggle {
          display: flex;
          background: var(--surface-sunk);
          border-radius: 10px;
          padding: 4px;
          margin-bottom: 32px;
        }
        .auth-method-toggle { margin-bottom: 0; }
        .auth-tab,
        .auth-method {
          flex: 1;
          min-height: 44px;
          border: none;
          border-radius: 6px;
          font: inherit;
          font-size: 0.875rem;
          font-weight: 600;
          cursor: pointer;
          background: transparent;
          color: var(--text-muted);
          transition: background-color 160ms cubic-bezier(0.2, 0, 0, 1), color 160ms cubic-bezier(0.2, 0, 0, 1);
        }
        .auth-tab:hover:not(.active),
        .auth-method:hover:not(.active) { color: var(--text); background: var(--surface-hover); }
        .auth-tab.active,
        .auth-method.active {
          background: var(--surface);
          color: var(--text);
          box-shadow: var(--shadow-sm);
        }

        .auth-heading { margin-bottom: 24px; }
        .auth-heading-title {
          font-size: 1.375rem;
          font-weight: 600;
          line-height: 1.2;
          letter-spacing: -0.01em;
          margin: 0 0 8px;
        }
        .auth-heading-sub {
          font-size: 0.875rem;
          line-height: 1.5;
          color: var(--text-muted);
        }

        /* Fields */
        .auth-field { display: flex; flex-direction: column; gap: 8px; }
        .auth-label {
          font-size: 0.875rem;
          font-weight: 600;
          color: var(--text);
        }
        .auth-input {
          width: 100%;
          min-height: 48px;
          padding: 12px 14px;
          font: inherit;
          font-size: 1rem;
          color: var(--text);
          background: var(--surface);
          border: 1px solid var(--line-field);
          border-radius: 8px;
          transition: border-color 160ms cubic-bezier(0.2, 0, 0, 1), box-shadow 160ms cubic-bezier(0.2, 0, 0, 1);
        }
        .auth-input.has-toggle { padding-right: 52px; }
        .auth-input::placeholder { color: var(--text-subtle); }
        .auth-input:hover { border-color: var(--text-muted); }
        .auth-input:focus { outline: none; border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }
        .auth-input[aria-invalid="true"] { border-color: var(--danger); }
        .auth-input[aria-invalid="true"]:focus { box-shadow: 0 0 0 1px var(--danger); }
        .auth-reveal {
          position: absolute;
          right: 2px;
          top: 50%;
          transform: translateY(-50%);
          width: 44px;
          height: 44px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: none;
          border: none;
          border-radius: 6px;
          color: var(--text-subtle);
          cursor: pointer;
          transition: color 160ms cubic-bezier(0.2, 0, 0, 1);
        }
        .auth-reveal:hover { color: var(--text); }
        .auth-field-error { font-size: 0.8125rem; color: var(--danger); line-height: 1.4; }

        .auth-body { margin: 0; font-size: 0.9375rem; line-height: 1.5; color: var(--text-muted); }
        .auth-help { margin: -4px 0 0; font-size: 0.8125rem; line-height: 1.5; color: var(--text-muted); }
        .auth-fine { margin: 0; font-size: 0.75rem; line-height: 1.5; color: var(--text-subtle); }
        .auth-inline-link { color: var(--text); text-decoration: underline; text-underline-offset: 2px; }
        .auth-inline-link:hover { color: var(--accent); }
        .auth-status { margin: 0; font-size: 0.8125rem; color: var(--accent-ink); }

        .auth-consent {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 12px 0;
          font-size: 0.875rem;
          line-height: 1.5;
          color: var(--text-muted);
          cursor: pointer;
        }
        .auth-consent input { width: 20px; height: 20px; margin: 1px 0 0; flex-shrink: 0; accent-color: var(--accent); }

        .auth-alert {
          padding: 12px 14px;
          background: var(--danger-tint);
          border-radius: 8px;
          font-size: 0.875rem;
          line-height: 1.45;
          color: var(--danger);
        }

        .auth-notice {
          padding: 16px;
          background: var(--notice-tint);
          border-radius: 10px;
        }
        .auth-notice-title { margin: 0 0 4px; font-size: 0.9375rem; font-weight: 600; color: var(--text); }
        .auth-notice-body { margin: 0; font-size: 0.875rem; line-height: 1.5; color: var(--text-muted); }

        /* Primary action */
        .auth-btn {
          margin-top: 8px;
          min-height: 48px;
          width: 100%;
          border: none;
          border-radius: 8px;
          background: var(--accent);
          color: var(--text-on-accent);
          font: inherit;
          font-size: 1rem;
          font-weight: 600;
          cursor: pointer;
          transition: background-color 160ms cubic-bezier(0.2, 0, 0, 1), transform 160ms cubic-bezier(0.2, 0, 0, 1);
        }
        .auth-btn:hover:not(:disabled) { background: var(--accent-hover); }
        .auth-btn:active:not(:disabled) { transform: translateY(1px); }
        .auth-btn:disabled { background: var(--text-subtle); cursor: progress; }

        .auth-row-split { display: flex; justify-content: space-between; gap: 12px; margin-top: -4px; }
        .auth-text-btn {
          min-height: 44px;
          padding: 0;
          background: none;
          border: none;
          font: inherit;
          font-size: 0.875rem;
          font-weight: 600;
          color: var(--accent);
          cursor: pointer;
          text-underline-offset: 3px;
        }
        .auth-text-btn:hover:not(:disabled) { text-decoration: underline; }
        .auth-text-btn.is-quiet { font-weight: 400; color: var(--text-muted); }
        .auth-text-btn:disabled { color: var(--text-subtle); cursor: progress; }

        .auth-hint {
          margin: 24px 0 0;
          font-size: 0.8125rem;
          color: var(--text-subtle);
          line-height: 1.5;
        }

        /* ── Tablet ── */
        @media (max-width: 900px) and (min-width: 641px) {
          .auth-left { width: 44%; min-width: 260px; padding: 32px; }
          .auth-home-link { margin-bottom: 64px; }
          .auth-ledger { grid-template-columns: 1fr; row-gap: 4px; }
          .auth-ledger dd { margin-bottom: 8px; }
        }

        .auth-logo-mobile { display: none; }

        /* ── Phone: one column, the form first ── */
        @media (max-width: 640px) {
          .auth-root { flex-direction: column; }
          .auth-left { display: none; }
          .auth-right {
            min-height: 100dvh;
            padding: 24px 16px 32px;
            flex-direction: column;
            align-items: stretch;
            justify-content: flex-start;
          }
          .auth-form-card { max-width: 100%; }
          .auth-tabs { margin-bottom: 24px; }
          .auth-logo-mobile {
            display: block;
            width: 132px;
            height: 32px;
            margin: 0 0 40px;
            flex-shrink: 0;
            background-color: var(--ink);
            -webkit-mask: url('/assets/agribridge-logo-white.svg') no-repeat left center / contain;
                    mask: url('/assets/agribridge-logo-white.svg') no-repeat left center / contain;
          }
        }
      `}</style>
    </div>
  );
}
