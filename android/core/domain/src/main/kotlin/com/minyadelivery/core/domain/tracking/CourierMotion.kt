package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.exp

/** One real position of the courier, at the courier's own time. [speedMs] is null when the phone gave none. */
data class CourierSample(val atMs: Long, val point: GeoPoint, val headingDeg: Double, val speedMs: Double? = null)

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
 * Plays the real positions back at the speed they happened. Between two of them the courier rides along the streets
 * and faces the way they move, whatever the phone's compass says. It never runs ahead of the newest position, never
 * goes back for a late one, and after a long silence it appears at the new place instead of inventing a way there.
 * Times given as nowMs come from one steady clock. Main thread only.
 */
class CourierMotion {
    /** The courier at [atMs]; [way] is how they came here from the stop before, null when they stood still. */
    private class Stop(val atMs: Long, val point: GeoPoint, val headingDeg: Double, val way: CourierWay?)

    private val stops = ArrayDeque<Stop>()
    private val passed = ArrayDeque<GeoPoint>()
    private var playAtMs = 0.0
    private var lastNowMs: Long? = null
    private var headingDeg = 0.0
    private var leanDeg = 0.0
    private var lost = false

    /** The town's streets, once loaded; positions that come before are joined by straight lines. */
    var streets: StreetRouter? = null

    val lastSeenMs: Long? get() = stops.lastOrNull()?.atMs

    fun add(incoming: List<CourierSample>, nowMs: Long) {
        advance(nowMs)
        for (sample in incoming.sortedBy { it.atMs }) {
            val last = stops.lastOrNull()
            if (last != null && sample.atMs <= last.atMs) continue
            lost = false
            if (last == null || sample.atMs - last.atMs > MAX_SILENCE_MS) {
                val standing = standingAt(streets, sample.point, sample.headingDeg)
                stops.clear()
                passed.clear()
                passed += standing.point
                playAtMs = sample.atMs.toDouble()
                headingDeg = standing.headingDeg
                leanDeg = 0.0
                stops += Stop(sample.atMs, standing.point, standing.headingDeg, way = null)
                continue
            }
            stops += next(last, sample)
        }
    }

    private fun next(last: Stop, sample: CourierSample): Stop {
        // A phone lying still reports small moves and any direction: keep the place and direction it had.
        val movedM = distanceM(last.point, sample.point)
        if (movedM < STILL_M || (sample.speedMs == 0.0 && movedM < STILL_NO_SPEED_M)) {
            return Stop(sample.atMs, last.point, last.headingDeg, way = null)
        }
        val way = CourierWay.between(streets, last.point, last.headingDeg, sample.point)
        return Stop(sample.atMs, way.pointAt(way.lengthM), way.headingAt(way.lengthM), way)
    }

    fun markLost() {
        lost = true
        leanDeg = 0.0
    }

    fun pose(nowMs: Long): CourierPose? {
        advance(nowMs)
        val here = position() ?: return null
        val riding = stops.drop(1).any { it.way != null }
        return CourierPose(here, headingDeg, leanDeg, lost, moving = !lost && (riding || abs(leanDeg) > 0.2))
    }

    /** The way really covered, oldest first, at most [TRAIL_M] long, ending where the courier is drawn. */
    fun trail(): List<GeoPoint> {
        val here = position() ?: return emptyList()
        val out = mutableListOf(here)
        var left = TRAIL_M
        val ridden = stops.getOrNull(1)?.let { it.way?.passed(along(stops.first(), it)) }.orEmpty()
        for (point in (passed + ridden).asReversed()) {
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

    private fun backlogMs(): Double = (stops.lastOrNull()?.atMs ?: 0L) - playAtMs

    private fun advance(nowMs: Long) {
        val elapsed = (nowMs - (lastNowMs ?: nowMs)).coerceAtLeast(0)
        lastNowMs = nowMs
        if (stops.isEmpty() || lost || elapsed == 0L) return

        // A little faster when far behind, so the picture never drifts away from the truth.
        val speed = (backlogMs() / COMFORTABLE_BACKLOG_MS).coerceIn(1.0, MAX_SPEED)
        playAtMs = (playAtMs + elapsed * speed).coerceAtMost(stops.last().atMs.toDouble())
        while (stops.size > 1 && stops[1].atMs <= playAtMs) {
            stops.removeFirst()
            val reached = stops.first()
            reached.way?.let { passed += it.passed(it.lengthM) }
            passed += reached.point
        }
        while (passed.size > MAX_PASSED) passed.removeFirst()

        val before = headingDeg
        val from = stops.first()
        val to = stops.getOrNull(1)
        headingDeg = to?.way?.headingAt(along(from, to)) ?: from.headingDeg
        val turnPerSecond = shortestTurnDeg(before, headingDeg) * 1000 / elapsed
        val target = (turnPerSecond * LEAN_PER_TURN).coerceIn(-MAX_LEAN_DEG, MAX_LEAN_DEG)
        leanDeg += (target - leanDeg) * (1 - exp(-elapsed / LEAN_SETTLE_MS))
    }

    private fun along(from: Stop, to: Stop): Double =
        ((playAtMs - from.atMs) / (to.atMs - from.atMs)).coerceIn(0.0, 1.0) * (to.way?.lengthM ?: 0.0)

    private fun position(): GeoPoint? {
        val from = stops.firstOrNull() ?: return null
        val to = stops.getOrNull(1) ?: return from.point
        return to.way?.pointAt(along(from, to)) ?: from.point
    }

    companion object {
        const val TRAIL_M = 300.0
        const val MAX_LEAN_DEG = 16.0
        private const val MAX_SILENCE_MS = 30_000L
        private const val STILL_M = 4.0
        private const val STILL_NO_SPEED_M = 15.0
        private const val COMFORTABLE_BACKLOG_MS = 7_000.0
        private const val MAX_SPEED = 2.5
        private const val LEAN_PER_TURN = 0.55
        private const val LEAN_SETTLE_MS = 350.0
        private const val MAX_PASSED = 400
    }
}
