package com.minyadelivery.core.domain.courier

import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.geoDistM
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The hub's `cfg` frame: how often to send, and how close two kept samples may be. */
data class LocationCadence(
    val busyMs: Long = 5_000L,
    val freeMs: Long = 15_000L,
    val idleMs: Long = 60_000L,
    val sampleMs: Long = 2_000L,
)

/** One `loc` frame ready to send. */
data class LocFrame(val seq: Long, val json: String, val pointCount: Int)

/**
 * Collects the phone's fixes and decides when to send a `loc` frame (docs/REALTIME_PROTOCOL.md).
 *
 * - Keeps at most one sample per [LocationCadence.sampleMs], newest wins, and at most 20 per frame.
 * - Sends every `busy` ms with an order, every `free` ms without one, and every `idle` ms when the
 *   courier has not moved [IDLE_RADIUS_M] in [IDLE_AFTER_MS].
 * - Coordinates are degrees × 1e6, speed dm/s, bearing 0–359, accuracy whole metres, `dt` ascending.
 *
 * Not thread-safe: one owner calls it.
 */
class CourierLocationBatcher(cadence: LocationCadence = LocationCadence()) {
    var cadence: LocationCadence = cadence
        private set

    private val pending = ArrayList<CourierFix>()
    private val recent = ArrayDeque<CourierFix>()
    private var seq = 0L
    private var lastSentAtMs: Long? = null

    /** When the newest kept sample's window opened; a fix inside the window replaces that sample. */
    private var windowStartMs = Long.MIN_VALUE

    fun updateCadence(next: LocationCadence) {
        cadence = next
    }

    /** A new socket starts its sequence again; points not sent yet are kept. */
    fun resetSequence() {
        seq = 0L
        lastSentAtMs = null
    }

    fun add(fix: CourierFix) {
        val last = pending.lastOrNull()
        if (last != null) {
            if (fix.atMs <= last.atMs) return
            if (fix.atMs - windowStartMs < cadence.sampleMs) {
                pending[pending.size - 1] = fix
                remember(fix)
                return
            }
        }
        windowStartMs = fix.atMs
        pending.add(fix)
        while (pending.size > MAX_POINTS) pending.removeAt(0)
        remember(fix)
    }

    /** True when the courier stayed within [IDLE_RADIUS_M] for the last [IDLE_AFTER_MS]. */
    fun isIdle(nowMs: Long): Boolean {
        val newest = recent.lastOrNull() ?: return false
        val oldest = recent.firstOrNull() ?: return false
        if (newest.atMs - oldest.atMs < IDLE_AFTER_MS || nowMs - newest.atMs > IDLE_AFTER_MS) return false
        return recent.all { geoDistM(it.point, newest.point) <= IDLE_RADIUS_M }
    }

    fun intervalMs(busy: Boolean, nowMs: Long): Long = when {
        busy -> cadence.busyMs
        isIdle(nowMs) -> cadence.idleMs
        else -> cadence.freeMs
    }

    /** The frame to send now, or null when it is not time yet or nothing is waiting. */
    fun frameIfDue(nowMs: Long, busy: Boolean): LocFrame? {
        if (pending.isEmpty()) return null
        val last = lastSentAtMs
        if (last != null && nowMs - last < intervalMs(busy, nowMs)) return null
        return buildFrame(nowMs, busy)
    }

    /** The frame to send right away (a step changed, or a socket just opened), or null when nothing is waiting. */
    fun frameNow(nowMs: Long, busy: Boolean): LocFrame? = if (pending.isEmpty()) null else buildFrame(nowMs, busy)

    private fun buildFrame(nowMs: Long, busy: Boolean): LocFrame {
        val points = pending.toList()
        pending.clear()
        lastSentAtMs = nowMs
        seq += 1
        val ts = points.first().atMs
        val json = buildString {
            append("{\"t\":\"loc\",\"s\":").append(seq)
            append(",\"ts\":").append(ts)
            append(",\"st\":\"").append(if (busy) "busy" else "free").append("\"")
            append(",\"p\":[")
            points.forEachIndexed { i, fix ->
                if (i > 0) append(',')
                append('[')
                append(fix.atMs - ts).append(',')
                append((fix.point.lat * 1e6).roundToLong()).append(',')
                append((fix.point.lng * 1e6).roundToLong()).append(',')
                append(wireBearing(fix.bearingDeg)).append(',')
                append(if (fix.speedMps.isFinite()) (fix.speedMps * 10.0).roundToInt().coerceAtLeast(0) else 0).append(',')
                append(fix.accuracyM.coerceAtLeast(0))
                append(']')
            }
            append("]}")
        }
        return LocFrame(seq = seq, json = json, pointCount = points.size)
    }

    private fun remember(fix: CourierFix) {
        recent.addLast(fix)
        while (recent.size > 1 && fix.atMs - recent.first().atMs > IDLE_AFTER_MS + cadence.sampleMs) {
            recent.removeFirst()
        }
    }

    companion object {
        const val MAX_POINTS = 20
        const val IDLE_RADIUS_M = 25.0
        const val IDLE_AFTER_MS = 120_000L

        internal fun wireBearing(deg: Int): Int {
            val r = deg % 360
            return if (r < 0) r + 360 else r
        }
    }
}
