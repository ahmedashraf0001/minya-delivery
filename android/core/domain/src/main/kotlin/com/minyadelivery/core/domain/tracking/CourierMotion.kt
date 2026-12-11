package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.min

/** Where to draw the courier at one moment. */
data class CourierPose(
    val point: GeoPoint,
    /** 0 is north, clockwise. */
    val headingDeg: Double,
    /** Into a bend, -16 to 16; positive while turning clockwise. */
    val leanDeg: Double,
    /** True while the drawn pose is still changing. False: draw once and rest. */
    val moving: Boolean,
)

/**
 * Plays the courier's real positions back a little behind real time, so the drawn rider moves over the
 * real gap between two samples and never past the newest one. Nothing is guessed ahead: without a new
 * position the rider stops at the last one. After a long silence the rider jumps instead of gliding.
 *
 * Server time is mapped to the phone's clock by the smallest gap seen between a frame's newest point
 * and its arrival, so a phone clock that is off does not matter.
 */
class CourierMotion(
    /** How far behind the newest data the playback runs: about one busy reporting interval. */
    private val playbackDelayMs: Long = DEFAULT_PLAYBACK_DELAY_MS,
) {
    private val fixes = ArrayList<CourierFix>()
    private var clockOffsetMs: Long? = null
    private var lastHeading: Double? = null
    private var lastLean = 0.0
    private var lastPoseAtMs: Long? = null

    /** The newest position the courier reported, or null. */
    val latest: CourierFix? get() = fixes.lastOrNull()

    /** Adds a frame's points. Points not newer than the newest known one are ignored. */
    fun add(newFixes: List<CourierFix>, receivedAtMs: Long) {
        if (newFixes.isEmpty()) return
        val offset = receivedAtMs - newFixes.maxOf { it.atMs }
        clockOffsetMs = clockOffsetMs?.let { min(it, offset) } ?: offset
        for (fix in newFixes.sortedBy { it.atMs }) {
            val last = fixes.lastOrNull()
            if (last != null && fix.atMs <= last.atMs) continue
            if (last != null && fix.atMs - last.atMs > MAX_GLIDE_GAP_MS) fixes.clear()
            fixes.add(fix)
        }
        val keepFrom = fixes.last().atMs - KEEP_MS
        while (fixes.size > 2 && fixes.first().atMs < keepFrom) fixes.removeAt(0)
    }

    fun clear() {
        fixes.clear()
        clockOffsetMs = null
        lastHeading = null
        lastLean = 0.0
        lastPoseAtMs = null
    }

    /** Reported positions up to the drawn moment, oldest first: what the trail behind the rider uses. */
    fun pointsBehind(nowMs: Long): List<GeoPoint> {
        val playAt = playbackTime(nowMs)
        return fixes.filter { it.atMs <= playAt }.map { it.point }
    }

    fun poseAt(nowMs: Long): CourierPose? {
        if (fixes.isEmpty()) return null
        val playAt = playbackTime(nowMs)
        val first = fixes.first()
        val last = fixes.last()

        var travelBearing: Double? = null
        val point: GeoPoint
        val gliding: Boolean
        when {
            playAt >= last.atMs -> {
                point = last.point
                gliding = false
            }
            playAt <= first.atMs -> {
                point = first.point
                gliding = true
            }
            else -> {
                var i = 1
                while (fixes[i].atMs < playAt) i++
                val a = fixes[i - 1]
                val b = fixes[i]
                val f = (playAt - a.atMs).toDouble() / (b.atMs - a.atMs)
                point = GeoPoint(
                    lat = a.point.lat + (b.point.lat - a.point.lat) * f,
                    lng = a.point.lng + (b.point.lng - a.point.lng) * f,
                )
                if (geoDistM(a.point, b.point) >= MIN_MOVE_FOR_BEARING_M) travelBearing = geoBearingDeg(a.point, b.point)
                gliding = true
            }
        }

        val reported = (if (playAt >= last.atMs) last else first).bearingDeg.toDouble()
        val wanted = travelBearing ?: lastHeading ?: reported
        val dtSec = lastPoseAtMs?.let { (nowMs - it).coerceIn(0, MAX_STEP_MS) / 1000.0 } ?: 0.0
        val previous = lastHeading ?: wanted
        val heading = normalize(previous + angleDiffDeg(previous, wanted) * smoothing(dtSec, HEADING_RATE))
        val turnRate = if (dtSec > 0) angleDiffDeg(previous, heading) / dtSec else 0.0
        val wantedLean = if (gliding) (turnRate * LEAN_PER_TURN_RATE).coerceIn(-MAX_LEAN_DEG, MAX_LEAN_DEG) else 0.0
        var lean = lastLean + (wantedLean - lastLean) * smoothing(dtSec, LEAN_RATE)
        if (abs(lean) < 0.05) lean = 0.0

        lastHeading = heading
        lastLean = lean
        lastPoseAtMs = nowMs
        val settling = abs(angleDiffDeg(heading, wanted)) > 0.5 || abs(lean) > 0.2
        return CourierPose(point, heading, lean, gliding || settling)
    }

    private fun playbackTime(nowMs: Long): Long = nowMs - (clockOffsetMs ?: 0L) - playbackDelayMs

    private fun smoothing(dtSec: Double, rate: Double): Double = 1 - exp(-rate * dtSec)

    private fun normalize(deg: Double): Double = ((deg % 360) + 360) % 360

    companion object {
        const val DEFAULT_PLAYBACK_DELAY_MS = 5_500L
        const val MAX_LEAN_DEG = 16.0

        /** Between two points further apart in time than this the rider jumps: no faked movement. */
        const val MAX_GLIDE_GAP_MS = 20_000L
        private const val KEEP_MS = 120_000L
        private const val MAX_STEP_MS = 250L
        private const val MIN_MOVE_FOR_BEARING_M = 1.5
        private const val HEADING_RATE = 6.0
        private const val LEAN_RATE = 5.0
        private const val LEAN_PER_TURN_RATE = 0.35
    }
}
