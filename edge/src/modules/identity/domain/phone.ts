const EGYPTIAN_MOBILE_RE = /^\+20(10|11|12|15)\d{8}$/;
const E164_RE = /^\+[1-9][0-9]{6,14}$/;
const EGYPTIAN_LOCAL_RE = /^01[0-9]{9}$/;
const DIGITS_ONLY_E164_RE = /^[1-9][0-9]{6,14}$/;

export function canonicalizePhone(raw: string): string | null {
  let clean = raw.replace(/[\s\-()[\]]+/g, "");
  if (clean.length === 0) {
    return null;
  }
  if (clean.startsWith("00")) {
    clean = `+${clean.slice(2)}`;
  } else if (EGYPTIAN_LOCAL_RE.test(clean)) {
    clean = `+20${clean.slice(1)}`;
  } else if (!clean.startsWith("+") && DIGITS_ONLY_E164_RE.test(clean)) {
    clean = `+${clean}`;
  }
  return E164_RE.test(clean) ? clean : null;
}

export function isEgyptianMobile(phone: string): boolean {
  return EGYPTIAN_MOBILE_RE.test(phone);
}
