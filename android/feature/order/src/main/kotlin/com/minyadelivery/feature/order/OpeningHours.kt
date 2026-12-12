package com.minyadelivery.feature.order

import android.content.res.Resources
import com.minyadelivery.core.domain.AppConfig
import com.minyadelivery.core.domain.minuteToClock12
import java.time.Instant
import java.time.ZoneId

private val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

/** A time as people here say it: the hour, then morning, noon, afternoon, evening or night (strings clock_*). */
internal fun spokenClock(resources: Resources, minuteOfDay: Int): String {
    val (h, m) = minuteToClock12(minuteOfDay)
    val clock = if (m == 0) "$h" else "$h:${m.toString().padStart(2, '0')}"
    val h24 = (minuteOfDay / 60) % 24
    val period = when (h24) {
        in 5..11 -> R.string.clock_morning
        in 12..14 -> R.string.clock_noon
        in 15..17 -> R.string.clock_afternoon
        in 18..19 -> R.string.clock_evening
        else -> R.string.clock_night
    }
    return resources.getString(period, clock)
}

/** When it opens next: today or tomorrow at the spoken time. */
internal fun spokenOpening(resources: Resources, config: AppConfig, nowMs: Long = System.currentTimeMillis()): String? {
    val at = config.opensAtMs ?: return null
    val opens = Instant.ofEpochMilli(at).atZone(CAIRO)
    val today = Instant.ofEpochMilli(nowMs).atZone(CAIRO).toLocalDate()
    val minute = opens.hour * 60 + opens.minute
    val day = if (opens.toLocalDate() == today) R.string.clock_today_at else R.string.clock_tomorrow_at
    return resources.getString(day, spokenClock(resources, minute))
}

/** The body of the closed screen, from the hours the server gave. */
internal fun closedBody(resources: Resources, config: AppConfig): String {
    val open = config.openMinute
    val close = config.closeMinute
    val back = spokenOpening(resources, config)
    return if (open != null && close != null && back != null) {
        resources.getString(R.string.closed_body, spokenClock(resources, open), spokenClock(resources, close), back)
    } else {
        resources.getString(R.string.closed_body_always)
    }
}
