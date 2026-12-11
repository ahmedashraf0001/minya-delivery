package com.minyadelivery.core.domain

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneRulesTest {

    private fun locateCanonicalCasesFile(): File {
        var dir = File(".").canonicalFile
        while (dir.parentFile != null) {
            val candidate = File(dir, "supabase/tests/canonical-phone-cases.json")
            if (candidate.exists()) return candidate
            dir = dir.parentFile
        }
        error("Could not find supabase/tests/canonical-phone-cases.json from ${File(".").canonicalPath}")
    }

    @Test
    fun canonicalizePhoneMatchesServerGoldenCases() {
        val casesFile = locateCanonicalCasesFile()
        val array = Json.parseToJsonElement(casesFile.readText()).jsonArray
        assertTrue("Expected non-empty golden cases", array.size >= 25)

        for (element in array) {
            val obj = element.jsonObject
            val input = obj.getValue("input").jsonPrimitive.content
            val expectedElement = obj.getValue("expected")
            val expected = if (expectedElement is JsonNull) null else expectedElement.jsonPrimitive.content
            assertEquals(
                "Input '$input'",
                expected,
                PhoneRules.canonicalizePhone(input),
            )
        }
    }

    @Test
    fun egyptianMobileAcceptsOnly010_011_012_015() {
        assertTrue(PhoneRules.isEgyptianMobile("+201012345678"))
        assertTrue(PhoneRules.isEgyptianMobile("+201112345678"))
        assertTrue(PhoneRules.isEgyptianMobile("+201212345678"))
        assertTrue(PhoneRules.isEgyptianMobile("+201512345678"))

        assertFalse(PhoneRules.isEgyptianMobile("+201312345678"))
        assertFalse(PhoneRules.isEgyptianMobile("+201412345678"))
        assertFalse(PhoneRules.isEgyptianMobile("+14155551234"))
        assertFalse(PhoneRules.isEgyptianMobile("01012345678"))
    }

    @Test
    fun normalizeEgyptianInputHandlesPrefixOmissionAndArabicDigits() {
        assertEquals("+201012345678", PhoneRules.normalizeEgyptianInput("01012345678"))
        assertEquals("+201012345678", PhoneRules.normalizeEgyptianInput("1012345678"))
        assertEquals("+201512345678", PhoneRules.normalizeEgyptianInput("١٥ ١٢٣٤ ٥٦٧٨"))
        assertEquals("+201212345678", PhoneRules.normalizeEgyptianInput("٠١٢-١٢٣٤-٥٦٧٨"))
        assertEquals("+201112345678", PhoneRules.normalizeEgyptianInput("+20 11 1234 5678"))
        assertNull(PhoneRules.normalizeEgyptianInput("+14155551234"))
        assertNull(PhoneRules.normalizeEgyptianInput("01312345678"))
    }

    @Test
    fun formatForDisplayFormatsEgyptianMobileInWesternDigits() {
        assertEquals("010 1234 5678", PhoneRules.formatForDisplay("+201012345678"))
        assertEquals("+14155551234", PhoneRules.formatForDisplay("+14155551234"))
    }

    @Test
    fun extractOtpCodeFindsSixDigitCodeIncludingArabicIndic() {
        assertEquals("482915", PhoneRules.extractOtpCode("كود التأكيد الخاص بك هو 482915 صالح لمدة 5 دقائق"))
        assertEquals("482915", PhoneRules.extractOtpCode("كود الدخول ٤٨٢٩١٥"))
        assertNull(PhoneRules.extractOtpCode("لا يوجد كود هنا 12345"))
    }
}
