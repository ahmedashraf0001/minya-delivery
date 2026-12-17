package com.minyadelivery.feature.order

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Times and dates as people here say them, in Egyptian Arabic with Western digits. Pure: the caller passes the current
 * time, and the Cairo zone is the same one the opening hours use. The words live here, not in res, because the plural
 * of a count (1, 2, 3-10, 11+) is picked in code and unit-tested without Android.
 */
internal object ArabicTime {
    val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

    private val MONTHS = listOf(
        "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
        "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
    )

    /** "دقيقة", "دقيقتين", "3 دقايق", "11 دقيقة". */
    fun minutes(n: Long): String = counted(n, "دقيقة", "دقيقتين", "دقايق", "دقيقة")

    /** "ساعة", "ساعتين", "3 ساعات", "11 ساعة". */
    fun hours(n: Long): String = counted(n, "ساعة", "ساعتين", "ساعات", "ساعة")

    private fun counted(n: Long, one: String, two: String, few: String, many: String): String = when (n) {
        1L -> one
        2L -> two
        in 3L..10L -> "$n $few"
        else -> "$n $many"
    }

    /** "5:38 م": twelve-hour clock in Cairo, ص before noon and م after. */
    fun clock(epochMs: Long): String {
        val t = Instant.ofEpochMilli(epochMs).atZone(CAIRO)
        val h12 = (t.hour % 12).let { if (it == 0) 12 else it }
        return "$h12:${t.minute.toString().padStart(2, '0')} ${if (t.hour < 12) "ص" else "م"}"
    }

    /** "النهارده 5:38 م" today, "إمبارح" yesterday, otherwise "12 ديسمبر" (with the year when it is not this one). */
    fun dayAndTime(epochMs: Long, nowMs: Long): String {
        val day = Instant.ofEpochMilli(epochMs).atZone(CAIRO).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(CAIRO).toLocalDate()
        return if (day == today) "النهارده ${clock(epochMs)}" else dayName(day, today)
    }

    /** "دلوقتي", "من 53 دقيقة", "من ساعتين", then "إمبارح" or the date. */
    fun ago(epochMs: Long, nowMs: Long): String {
        val minutes = (nowMs - epochMs) / 60_000L
        if (minutes < 1L) return "دلوقتي"
        if (minutes < 60L) return "من ${minutes(minutes)}"
        val day = Instant.ofEpochMilli(epochMs).atZone(CAIRO).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(CAIRO).toLocalDate()
        return if (day == today) "من ${hours(minutes / 60L)}" else dayName(day, today)
    }

    private fun dayName(day: LocalDate, today: LocalDate): String = when {
        day == today.minusDays(1) -> "إمبارح"
        day.year == today.year -> "${day.dayOfMonth} ${MONTHS[day.monthValue - 1]}"
        else -> "${day.dayOfMonth} ${MONTHS[day.monthValue - 1]} ${day.year}"
    }

    /** The server's ISO time as epoch milliseconds; null when it cannot be read. */
    fun parseIso(iso: String): Long? = runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()
}
