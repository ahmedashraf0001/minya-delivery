package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

data class CameraPose(val center: GeoPoint, val zoom: Double)

/** The map's size and the parts of it that are covered, in the same unit as a map point (dp). */
data class MapFrame(val width: Double, val height: Double, val coveredTop: Double, val coveredBottom: Double)

private const val WORLD_SIZE = 512.0
private const val EARTH_M = 40_075_016.686

fun metresPerPoint(lat: Double, zoom: Double): Double =
    EARTH_M * cos(Math.toRadians(lat)) / (WORLD_SIZE * 2.0.pow(zoom))

/** How far the middle of the uncovered part lies above the middle of the map. */
private fun MapFrame.lift(): Double = (coveredBottom - coveredTop) / 2

private fun GeoPoint.placedIn(frame: MapFrame, zoom: Double): GeoPoint =
    movedBy(eastM = 0.0, northM = -frame.lift() * metresPerPoint(lat, zoom))

/** Shows all [points] inside the uncovered part of the map. */
fun poseShowing(points: List<GeoPoint>, frame: MapFrame, marginDp: Double = 48.0): CameraPose {
    require(points.isNotEmpty())
    val west = points.minOf { it.lng }
    val east = points.maxOf { it.lng }
    val south = points.minOf { it.lat }
    val north = points.maxOf { it.lat }
    val middle = GeoPoint(lat = (south + north) / 2, lng = (west + east) / 2)
    val wideM = max(1.0, (east - west) * metresPerLngDeg(middle.lat))
    val tallM = max(1.0, distanceM(GeoPoint(south, middle.lng), GeoPoint(north, middle.lng)))
    val freeWidth = max(1.0, frame.width - 2 * marginDp)
    val freeHeight = max(1.0, frame.height - frame.coveredTop - frame.coveredBottom - 2 * marginDp)
    val scale = min(freeWidth / wideM, freeHeight / tallM)
    val zoom = (ln(scale * metresPerPoint(middle.lat, 0.0)) / ln(2.0)).coerceIn(12.0, FollowCamera.FOLLOW_ZOOM)
    return CameraPose(middle.placedIn(frame, zoom), zoom)
}

/** Flies to the courier, follows them looking ahead, and lets go when the map is touched. North stays up. */
class FollowCamera(start: CameraPose) {
    enum class Mode { RESTING, FLYING, FOLLOWING, HELD }

    var mode = Mode.RESTING
        private set
    var pose = start
        private set
    private var from = start
    private var sinceMs = 0L
    private var lastMs = 0L
    private var lookDeg: Double? = null

    fun rest(at: CameraPose) {
        mode = Mode.RESTING
        pose = at
    }

    fun follow(nowMs: Long, reducedMotion: Boolean) {
        from = pose
        sinceMs = nowMs
        lastMs = nowMs
        mode = if (reducedMotion) Mode.FOLLOWING else Mode.FLYING
    }

    /** The person moved the map: it is theirs until they ask to follow again. */
    fun hold(at: CameraPose) {
        mode = Mode.HELD
        pose = at
    }

    fun step(nowMs: Long, courier: CourierPose?, frame: MapFrame): CameraPose {
        val seconds = ((nowMs - lastMs) / 1000.0).coerceIn(0.0, 0.1)
        lastMs = nowMs
        if (courier == null || mode == Mode.RESTING || mode == Mode.HELD) return pose
        val target = behind(courier, seconds, frame)
        val u = if (mode == Mode.FLYING) ((nowMs - sinceMs) / FLIGHT_MS).coerceIn(0.0, 1.0) else 1.0
        if (u >= 1.0) {
            mode = Mode.FOLLOWING
            pose = target
        } else {
            val f = easeInOut(u)
            pose = CameraPose(
                center = between(from.center, target.center, f),
                zoom = from.zoom + (target.zoom - from.zoom) * f - sin(PI * f) * PULL_BACK,
            )
        }
        return pose
    }

    private fun behind(courier: CourierPose, seconds: Double, frame: MapFrame): CameraPose {
        val look = lookDeg?.let {
            normalizeDeg(it + shortestTurnDeg(it, courier.headingDeg) * min(1.0, seconds * LOOK_RATE))
        } ?: courier.headingDeg
        lookDeg = look
        val rad = Math.toRadians(look)
        val ahead = courier.point.movedBy(eastM = sin(rad) * LOOK_AHEAD_M, northM = cos(rad) * LOOK_AHEAD_M)
        return CameraPose(ahead.placedIn(frame, FOLLOW_ZOOM), FOLLOW_ZOOM)
    }

    companion object {
        const val FOLLOW_ZOOM = 16.75
        private const val FLIGHT_MS = 1_250.0
        private const val PULL_BACK = 0.22
        private const val LOOK_AHEAD_M = 46.0
        private const val LOOK_RATE = 1.6

        fun easeInOut(x: Double): Double = when {
            x <= 0 -> 0.0
            x >= 1 -> 1.0
            x < 0.5 -> 4 * x * x * x
            else -> 1 - (-2 * x + 2).pow(3) / 2
        }
    }
}
