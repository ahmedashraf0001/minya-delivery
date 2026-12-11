package com.minyadelivery.core.domain.tracking

import kotlin.math.min
import kotlin.math.pow

/** What to do after the live socket closed (docs/REALTIME_PROTOCOL.md, "Client rules"). */
sealed interface AfterClose {
    /** Try again after the usual jittered wait, plus at least [minWaitMs]. */
    data class Retry(val minWaitMs: Long, val resetAttempts: Boolean) : AfterClose

    /** Another screen took this order's link over. Do not reconnect by itself. */
    data object Stop : AfterClose
}

object ReconnectPolicy {
    const val BASE_MS = 4_000L
    const val MAX_MS = 30_000L
    const val STABLE_AFTER_MS = 30_000L
    const val SLOW_RETRY_MS = 60_000L

    const val CLOSE_REPLACED = 4001
    const val CLOSE_INVALID = 4002
    const val CLOSE_SESSION_OVER = 4003
    const val CLOSE_FLOOD = 4008

    /** Full jitter: random(0, min(30 s, 4 s * 2^attempt)). [random] is in 0 until 1. */
    fun delayMs(attempt: Int, random: Double): Long {
        val cap = min(MAX_MS.toDouble(), BASE_MS * 2.0.pow(attempt.coerceIn(0, 16)))
        return (random.coerceIn(0.0, 1.0) * cap).toLong()
    }

    fun afterClose(code: Int): AfterClose = when (code) {
        CLOSE_REPLACED -> AfterClose.Stop
        // The session ran out: a new ticket is the fix, so there is nothing to back off from.
        CLOSE_SESSION_OVER -> AfterClose.Retry(minWaitMs = 0, resetAttempts = true)
        CLOSE_INVALID, CLOSE_FLOOD -> AfterClose.Retry(minWaitMs = SLOW_RETRY_MS, resetAttempts = false)
        else -> AfterClose.Retry(minWaitMs = 0, resetAttempts = false)
    }
}
