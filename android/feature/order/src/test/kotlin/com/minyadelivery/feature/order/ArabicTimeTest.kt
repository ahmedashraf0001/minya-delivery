package com.minyadelivery.feature.order

import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Test

class ArabicTimeTest {
    private fun ms(y: Int, mo: Int, d: Int, h: Int, mi: Int): Long =
        ZonedDateTime.of(y, mo, d, h, mi, 0, 0, ArabicTime.CAIRO).toInstant().toEpochMilli()

    private val now = ms(2026, 12, 17, 18, 0)

    /** The same words as res/values/strings.xml `time_*`. */
    private val time = ArabicTime(
        TimeWords(
            minute = CountedWord("دقيقة", "دقيقتين", "دقايق", "دقيقة"),
            hour = CountedWord("ساعة", "ساعتين", "ساعات", "ساعة"),
            am = "ص", pm = "م", today = "النهارده %1\$s", yesterday = "إمبارح", now = "دلوقتي", ago = "من %1\$s",
            months = listOf("يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"),
        ),
    )

    @Test
    fun pluralsForMinutes() {
        assertEquals("دقيقة", time.minutes(1))
        assertEquals("دقيقتين", time.minutes(2))
        assertEquals("3 دقايق", time.minutes(3))
        assertEquals("10 دقايق", time.minutes(10))
        assertEquals("11 دقيقة", time.minutes(11))
        assertEquals("53 دقيقة", time.minutes(53))
    }

    @Test
    fun pluralsForHours() {
        assertEquals("ساعة", time.hours(1))
        assertEquals("ساعتين", time.hours(2))
        assertEquals("5 ساعات", time.hours(5))
        assertEquals("11 ساعة", time.hours(11))
    }

    @Test
    fun clockUsesTwelveHoursInCairo() {
        assertEquals("5:38 م", time.clock(ms(2026, 12, 17, 17, 38)))
        assertEquals("12:05 ص", time.clock(ms(2026, 12, 17, 0, 5)))
        assertEquals("12:00 م", time.clock(ms(2026, 12, 17, 12, 0)))
        // 15:38 UTC is 17:38 in Cairo in winter.
        assertEquals("5:38 م", time.clock(java.time.Instant.parse("2026-12-17T15:38:00Z").toEpochMilli()))
    }

    @Test
    fun dayAndTimeTodayYesterdayAndDate() {
        assertEquals("النهارده 5:38 م", time.dayAndTime(ms(2026, 12, 17, 17, 38), now))
        assertEquals("إمبارح", time.dayAndTime(ms(2026, 12, 16, 23, 59), now))
        assertEquals("12 ديسمبر", time.dayAndTime(ms(2026, 12, 12, 9, 0), now))
        assertEquals("30 ديسمبر 2025", time.dayAndTime(ms(2025, 12, 30, 9, 0), now))
    }

    @Test
    fun agoReadsAsMinutesHoursThenDays() {
        assertEquals("دلوقتي", time.ago(now - 20_000L, now))
        assertEquals("من دقيقة", time.ago(now - 60_000L, now))
        assertEquals("من 53 دقيقة", time.ago(now - 53 * 60_000L, now))
        assertEquals("من ساعتين", time.ago(ms(2026, 12, 17, 16, 0), now))
        assertEquals("من 3 ساعات", time.ago(ms(2026, 12, 17, 15, 0), now))
        assertEquals("إمبارح", time.ago(ms(2026, 12, 16, 17, 0), now))
        assertEquals("12 ديسمبر", time.ago(ms(2026, 12, 12, 17, 0), now))
    }

    @Test
    fun midnightIsANewDayEvenWithinTwentyFourHours() {
        val late = ms(2026, 12, 17, 0, 30)
        assertEquals("من 30 دقيقة", time.ago(ms(2026, 12, 17, 0, 0), late))
        assertEquals("إمبارح", time.ago(ms(2026, 12, 16, 22, 0), late))
    }

    @Test
    fun parseIso() {
        assertEquals(java.time.Instant.parse("2026-12-17T15:38:00Z").toEpochMilli(), ArabicTime.parseIso("2026-12-17T15:38:00Z"))
        assertEquals(null, ArabicTime.parseIso("nope"))
    }
}
