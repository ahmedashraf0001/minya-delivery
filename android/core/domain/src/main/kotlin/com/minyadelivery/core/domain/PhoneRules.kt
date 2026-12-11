package com.minyadelivery.core.domain

object PhoneRules {
    private val EGYPTIAN_MOBILE_RE = Regex("^\\+20(10|11|12|15)\\d{8}$")
    private val E164_RE = Regex("^\\+[1-9][0-9]{6,14}$")
    private val EGYPTIAN_LOCAL_RE = Regex("^01[0-9]{9}$")
    private val EGYPTIAN_NO_ZERO_RE = Regex("^(10|11|12|15)[0-9]{8}$")
    private val DIGITS_ONLY_E164_RE = Regex("^[1-9][0-9]{6,14}$")
    private val STRIP_SEPARATORS_RE = Regex("[\\s\\-()\\[\\]]+")
    private val SIX_DIGITS_RE = Regex("(?<!\\d)\\d{6}(?!\\d)")

    fun toWesternDigits(raw: String): String {
        val sb = StringBuilder(raw.length)
        for (ch in raw) {
            when (ch) {
                in '\u0660'..'\u0669' -> sb.append(('0'.code + (ch.code - '\u0660'.code)).toChar())
                in '\u06F0'..'\u06F9' -> sb.append(('0'.code + (ch.code - '\u06F0'.code)).toChar())
                else -> sb.append(ch)
            }
        }
        return sb.toString()
    }

    /**
     * Exact parity with edge/src/modules/identity/domain/phone.ts (`canonicalizePhone`).
     */
    fun canonicalizePhone(raw: String): String? {
        var clean = STRIP_SEPARATORS_RE.replace(raw, "")
        if (clean.isEmpty()) {
            return null
        }
        clean = when {
            clean.startsWith("00") -> "+${clean.drop(2)}"
            EGYPTIAN_LOCAL_RE.matches(clean) -> "+20${clean.drop(1)}"
            !clean.startsWith("+") && DIGITS_ONLY_E164_RE.matches(clean) -> "+$clean"
            else -> clean
        }
        return if (E164_RE.matches(clean)) clean else null
    }

    /**
     * Exact parity with edge/src/modules/identity/domain/phone.ts (`isEgyptianMobile`).
     */
    fun isEgyptianMobile(phone: String): Boolean = EGYPTIAN_MOBILE_RE.matches(phone)

    /**
     * Normalizes user-typed phone input (including Arabic-Indic digits and omitted leading zero
     * next to a +20 prefix) and enforces Egyptian mobile rules.
     */
    fun normalizeEgyptianInput(raw: String): String? {
        val western = toWesternDigits(raw)
        val stripped = STRIP_SEPARATORS_RE.replace(western, "")
        val candidate = if (EGYPTIAN_NO_ZERO_RE.matches(stripped)) {
            "0$stripped"
        } else {
            western
        }
        val canonical = canonicalizePhone(candidate) ?: return null
        return if (isEgyptianMobile(canonical)) canonical else null
    }

    fun formatForDisplay(canonicalPhone: String): String {
        if (!isEgyptianMobile(canonicalPhone)) {
            return canonicalPhone
        }
        val local = "0${canonicalPhone.removePrefix("+20")}"
        return "${local.substring(0, 3)} ${local.substring(3, 7)} ${local.substring(7, 11)}"
    }

    fun extractOtpCode(smsMessage: String): String? {
        val normalized = toWesternDigits(smsMessage)
        return SIX_DIGITS_RE.find(normalized)?.value
    }
}
