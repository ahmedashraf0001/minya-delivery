package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.exp

/** One real position of the courier, at the courier's own time. */
data class CourierSample(val atMs: Long, val point: GeoPoint, val headingDeg: Double)

/** Where the courier is drawn now. */
data class CourierPose(
    val point: GeoPoint,
    val headingDeg: Double,
    /** Into the bend: right is positive. */
    val leanDeg: Double,
    val lost: Boolean,
    val moving: Boolean,
)

/**
 * Plays the real positions back at the speed they happened. It never runs ahead of the newest one, never goes
 * back for a late one, and after a long silence it appears at the new place instead of inventing a way there.
 * Times given as nowMs come from one steady clock.
 */
class CourierMotion {
    private val samples = ArrayDeque<CourierSample>()
    private val passed = ArrayDeque<GeoPoint>()
    private var playAtMs = 0.0
    private var lastNowMs: Long? = null
    private var headingDeg = 0.0
    private var leanDeg = 0.0
    private var lost = false

    val lastSeenMs: Long? get() = samples.lastOrNull()?.atMs

    fun add(incoming: List<CourierSample>, nowMs: Long) {
        advance(nowMs)
        for (sample in incoming.sortedBy { it.atMs }) {
            val last = samples.lastOrNull()
            if (last != null && sample.atMs <= last.atMs) continue
            lost = false
            if (last == null || sample.atMs - last.atMs > MAX_SILENCE_MS) {
                samples.clear()
                passed.clear()
                passed += sample.point
                playAtMs = sample.atMs.toDouble()
                headingDeg = normalizeDeg(sample.headingDeg)
                leanDeg = 0.0
                samples += sample
                continue
            }
            // Standing still, a phone reports any direction: keep the one it had.
            val still = distanceM(last.point, sample.point) < STILL_M
            samples += if (still) sample.copy(headingDeg = last.headingDeg) else sample
        }
    }

    fun markLost() {
        lost = true
        leanDeg = 0.0
    }

    fun pose(nowMs: Long): CourierPose? {
        advance(nowMs)
        val here = position() ?: return null
        return CourierPose(here, headingDeg, leanDeg, lost, moving = !lost && (backlogMs() > 0 || abs(leanDeg) > 0.2))
    }

    /** The way really covered, oldest first, at most [TRAIL_M] long, ending where the courier is drawn. */
    fun trail(): List<GeoPoint> {
        val here = position() ?: return emptyList()
        val out = mutableListOf(here)
        var left = TRAIL_M
        for (point in passed.asReversed()) {
            val step = distanceM(out.last(), point)
            if (step < 0.05) continue
            if (step >= left) {
                out += between(out.last(), point, left / step)
                break
            }
            left -= step
            out += point
        }
        return out.asReversed()
    }

    private fun backlogMs(): Double = (samples.lastOrNull()?.atMs ?: 0L) - playAtMs

    private fun advance(nowMs: Long) {
        val elapsed = (nowMs - (lastNowMs ?: nowMs)).coerceAtLeast(0)
        lastNowMs = nowMs
        if (samples.isEmpty() || lost || elapsed == 0L) return

        // A little faster when far behind, so the picture never drifts away from the truth.
        val speed = (backlogMs() / COMFORTABLE_BACKLOG_MS).coerceIn(1.0, MAX_SPEED)
        playAtMs = (playAtMs + elapsed * speed).coerceAtMost(samples.last().atMs.toDouble())
        while (samples.size > 1 && samples[1].atMs <= playAtMs) {
            samples.removeFirst()
            passed += samples.first().point
        }
        while (passed.size > MAX_PASSED) passed.removeFirst()

        val before = headingDeg
        val next = samples.getOrNull(1)
        headingDeg = if (next == null) {
            normalizeDeg(samples.first().headingDeg)
        } else {
            val from = samples.first()
            normalizeDeg(from.headingDeg + shortestTurnDeg(from.headingDeg, next.headingDeg) * share(from, next))
        }
        val turnPerSecond = shortestTurnDeg(before, headingDeg) * 1000 / elapsed
        val target = (turnPerSecond * LEAN_PER_TURN).coerceIn(-MAX_LEAN_DEG, MAX_LEAN_DEG)
        leanDeg += (target - leanDeg) * (1 - exp(-elapsed / LEAN_SETTLE_MS))
    }

    private fun share(from: CourierSample, to: CourierSample): Double =
        ((playAtMs - from.atMs) / (to.atMs - from.atMs)).coerceIn(0.0, 1.0)

    private fun position(): GeoPoint? {
        val from = samples.firstOrNull() ?: return null
        val to = samples.getOrNull(1) ?: return from.point
        return between(from.point, to.point, share(from, to))
    }

    companion object {
        const val TRAIL_M = 300.0
        const val MAX_LEAN_DEG = 16.0
        private const val MAX_SILENCE_MS = 30_000L
        private const val STILL_M = 1.5
        private const val COMFORTABLE_BACKLOG_MS = 7_000.0
        private const val MAX_SPEED = 2.5
        private const val LEAN_PER_TURN = 0.55
        private const val LEAN_SETTLE_MS = 350.0
        private const val MAX_PASSED = 400
    }
}
