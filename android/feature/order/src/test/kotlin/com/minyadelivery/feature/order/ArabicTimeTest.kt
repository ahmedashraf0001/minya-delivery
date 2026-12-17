package com.minyadelivery.feature.order

import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Test

class ArabicTimeTest {
    private fun ms(y: Int, mo: Int, d: Int, h: Int, mi: Int): Long =
        ZonedDateTime.of(y, mo, d, h, mi, 0, 0, ArabicTime.CAIRO).toInstant().toEpochMilli()

    private val now = ms(2026, 12, 17, 18, 0)

    @Test
    fun pluralsForMinutes() {
        assertEquals("دقيقة", ArabicTime.minutes(1))
        assertEquals("دقيقتين", ArabicTime.minutes(2))
        assertEquals("3 دقايق", ArabicTime.minutes(3))
        assertEquals("10 دقايق", ArabicTime.minutes(10))
        assertEquals("11 دقيقة", ArabicTime.minutes(11))
        assertEquals("53 دقيقة", ArabicTime.minutes(53))
    }

    @Test
    fun pluralsForHours() {
        assertEquals("ساعة", ArabicTime.hours(1))
        assertEquals("ساعتين", ArabicTime.hours(2))
        assertEquals("5 ساعات", ArabicTime.hours(5))
        assertEquals("11 ساعة", ArabicTime.hours(11))
    }

    @Test
    fun clockUsesTwelveHoursInCairo() {
        assertEquals("5:38 م", ArabicTime.clock(ms(2026, 12, 17, 17, 38)))
        assertEquals("12:05 ص", ArabicTime.clock(ms(2026, 12, 17, 0, 5)))
        assertEquals("12:00 م", ArabicTime.clock(ms(2026, 12, 17, 12, 0)))
        // 15:38 UTC is 17:38 in Cairo in winter.
        assertEquals("5:38 م", ArabicTime.clock(java.time.Instant.parse("2026-12-17T15:38:00Z").toEpochMilli()))
    }

    @Test
    fun dayAndTimeTodayYesterdayAndDate() {
        assertEquals("النهارده 5:38 م", ArabicTime.dayAndTime(ms(2026, 12, 17, 17, 38), now))
        assertEquals("إمبارح", ArabicTime.dayAndTime(ms(2026, 12, 16, 23, 59), now))
        assertEquals("12 ديسمبر", ArabicTime.dayAndTime(ms(2026, 12, 12, 9, 0), now))
        assertEquals("30 ديسمبر 2025", ArabicTime.dayAndTime(ms(2025, 12, 30, 9, 0), now))
    }

    @Test
    fun agoReadsAsMinutesHoursThenDays() {
        assertEquals("دلوقتي", ArabicTime.ago(now - 20_000L, now))
        assertEquals("من دقيقة", ArabicTime.ago(now - 60_000L, now))
        assertEquals("من 53 دقيقة", ArabicTime.ago(now - 53 * 60_000L, now))
        assertEquals("من ساعتين", ArabicTime.ago(ms(2026, 12, 17, 16, 0), now))
        assertEquals("من 3 ساعات", ArabicTime.ago(ms(2026, 12, 17, 15, 0), now))
        assertEquals("إمبارح", ArabicTime.ago(ms(2026, 12, 16, 17, 0), now))
        assertEquals("12 ديسمبر", ArabicTime.ago(ms(2026, 12, 12, 17, 0), now))
    }

    @Test
    fun midnightIsANewDayEvenWithinTwentyFourHours() {
        val late = ms(2026, 12, 17, 0, 30)
        assertEquals("من 30 دقيقة", ArabicTime.ago(ms(2026, 12, 17, 0, 0), late))
        assertEquals("إمبارح", ArabicTime.ago(ms(2026, 12, 16, 22, 0), late))
    }

    @Test
    fun parseIso() {
        assertEquals(java.time.Instant.parse("2026-12-17T15:38:00Z").toEpochMilli(), ArabicTime.parseIso("2026-12-17T15:38:00Z"))
        assertEquals(null, ArabicTime.parseIso("nope"))
    }
}
