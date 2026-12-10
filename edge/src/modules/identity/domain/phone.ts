const EGYPTIAN_MOBILE_RE = /^\+20(10|11|12|15)\d{8}$/;
const DIGITS_ONLY_E164_RE = /^[1-9]\d{6,14}$/;

export function canonicalizePhone(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("+")) {
    return trimmed;
  }
  if (DIGITS_ONLY_E164_RE.test(trimmed)) {
    return `+${trimmed}`;
  }
  return trimmed;
}

export function isEgyptianMobile(phone: string): boolean {
  return EGYPTIAN_MOBILE_RE.test(phone);
}
