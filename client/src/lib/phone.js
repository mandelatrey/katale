// Normalize free-text phone input to E.164 for API submission.
//
// Rules:
//   +256700123456 → +256700123456   (already E.164)
//    0700123456   → +256700123456   (local Ugandan format — strip trunk 0)
//     700123456   → +256700123456   (bare digits — prefix)
//   empty / null  → ''
//
// The server's regex (^\+[1-9]\d{7,14}$) is the final validator; this
// function is a best-effort convenience so operators can type the shape
// they know.
export function toE164(input, cc = "+256") {
  if (!input) return "";
  const s = String(input).trim();
  if (s.startsWith("+")) return s.replace(/[\s-]/g, "");
  const digits = s.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return cc + digits.slice(1);
  return cc + digits;
}

// Split a stored E.164 number back into (countryCode, localDigits) so a
// PhoneInput can round-trip an existing value. Assumes Ugandan +256 by
// default when the stored value doesn't start with +.
export function splitE164(input, cc = "+256") {
  if (!input) return { cc, local: "" };
  const s = String(input).trim();
  if (s.startsWith(cc)) return { cc, local: s.slice(cc.length) };
  if (s.startsWith("+")) {
    const m = s.match(/^(\+\d{1,3})(\d+)$/);
    if (m) return { cc: m[1], local: m[2] };
  }
  return { cc, local: s.replace(/\D/g, "") };
}
