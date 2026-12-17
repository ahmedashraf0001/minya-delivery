package com.minyadelivery.feature.order

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalResources
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** A counted word: 1, 2, 3 to 10 and 11 or more take different forms in Egyptian Arabic. */
internal class CountedWord(val one: String, val two: String, val few: String, val many: String)

/** The words for times, from res (`time_*`), so they stay out of code. */
internal class TimeWords(
    val minute: CountedWord,
    val hour: CountedWord,
    /** Before noon and after noon. */
    val am: String,
    val pm: String,
    /** "%1$s" is the clock. */
    val today: String,
    val yesterday: String,
    val now: String,
    /** "%1$s" is a counted time. */
    val ago: String,
    val months: List<String>,
)

/**
 * Times and dates as people here say them, with Western digits. Pure: the caller passes the current time, and the
 * Cairo zone is the one the opening hours use. The plural of a count is picked here, so it is unit-tested without
 * Android.
 */
internal class ArabicTime(private val words: TimeWords) {

    /** A minute count in words: one, two, 3 to 10 and 11 or more each take their own form. */
    fun minutes(n: Long): String = counted(n, words.minute)

    /** An hour count in words, like [minutes]. */
    fun hours(n: Long): String = counted(n, words.hour)

    private fun counted(n: Long, word: CountedWord): String = when (n) {
        1L -> word.one
        2L -> word.two
        in 3L..10L -> "$n ${word.few}"
        else -> "$n ${word.many}"
    }

    /** Twelve-hour clock in Cairo, 5:38 with the before- or after-noon word. */
    fun clock(epochMs: Long): String {
        val t = Instant.ofEpochMilli(epochMs).atZone(CAIRO)
        val h12 = (t.hour % 12).let { if (it == 0) 12 else it }
        return "$h12:${t.minute.toString().padStart(2, '0')} ${if (t.hour < 12) words.am else words.pm}"
    }

    /** Today with the clock, yesterday as a word, otherwise day and month (and the year when it is not this one). */
    fun dayAndTime(epochMs: Long, nowMs: Long): String {
        val day = Instant.ofEpochMilli(epochMs).atZone(CAIRO).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(CAIRO).toLocalDate()
        return if (day == today) words.today.format(clock(epochMs)) else dayName(day, today)
    }

    /** Now, then minutes ago, hours ago, then yesterday or the date. */
    fun ago(epochMs: Long, nowMs: Long): String {
        val minutes = (nowMs - epochMs) / 60_000L
        if (minutes < 1L) return words.now
        if (minutes < 60L) return words.ago.format(minutes(minutes))
        val day = Instant.ofEpochMilli(epochMs).atZone(CAIRO).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(CAIRO).toLocalDate()
        return if (day == today) words.ago.format(hours(minutes / 60L)) else dayName(day, today)
    }

    private fun dayName(day: LocalDate, today: LocalDate): String = when {
        day == today.minusDays(1) -> words.yesterday
        day.year == today.year -> "${day.dayOfMonth} ${words.months[day.monthValue - 1]}"
        else -> "${day.dayOfMonth} ${words.months[day.monthValue - 1]} ${day.year}"
    }

    companion object {
        val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

        /** The server's ISO time as epoch milliseconds; null when it cannot be read. */
        fun parseIso(iso: String): Long? = runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()
    }
}

@Composable
internal fun rememberArabicTime(): ArabicTime {
    val res = LocalResources.current
    return remember(res) {
        ArabicTime(
            TimeWords(
                minute = CountedWord(
                    res.getString(R.string.time_minute_one), res.getString(R.string.time_minute_two),
                    res.getString(R.string.time_minute_few), res.getString(R.string.time_minute_many),
                ),
                hour = CountedWord(
                    res.getString(R.string.time_hour_one), res.getString(R.string.time_hour_two),
                    res.getString(R.string.time_hour_few), res.getString(R.string.time_hour_many),
                ),
                am = res.getString(R.string.time_am),
                pm = res.getString(R.string.time_pm),
                today = res.getString(R.string.time_today),
                yesterday = res.getString(R.string.time_yesterday),
                now = res.getString(R.string.time_now),
                ago = res.getString(R.string.time_ago),
                months = res.getStringArray(R.array.time_months).toList(),
            ),
        )
    }
}
