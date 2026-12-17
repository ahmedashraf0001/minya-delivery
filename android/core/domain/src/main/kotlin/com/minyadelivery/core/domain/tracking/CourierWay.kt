package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.min

/** Further than this from a street, the courier is in a yard or a field: draw the real position. */
private const val MAX_OFF_STREET_M = 30.0

/** A way by street much longer than the straight line is a wrong street, not where they rode. */
private const val MAX_DETOUR_FACTOR = 1.8
private const val MAX_DETOUR_EXTRA_M = 40.0

/** The bike turns from its old direction, and slides from its old place onto the street, over this much way. */
private const val JOIN_M = 12.0

/** Half of the stretch whose direction is the bike's direction: about a bike's length on the map. */
private const val FACING_M = 3.0

/** Where a courier who is not moving stands, and which way they face. */
internal class Standing(val point: GeoPoint, val headingDeg: Double)

/** On the street next to them, along it, the way round that is closer to what the phone reported. */
internal fun standingAt(streets: StreetRouter?, at: GeoPoint, reportedDeg: Double): Standing {
    val street = streets?.nearest(at)?.takeIf { it.offM <= MAX_OFF_STREET_M }
        ?: return Standing(at, normalizeDeg(reportedDeg))
    val along = bearingDeg(street.from, street.to)
    val back = abs(shortestTurnDeg(along, reportedDeg)) > 90
    return Standing(street.point, normalizeDeg(if (back) along + 180 else along))
}

/**
 * How the courier got from one reported position to the next: along the streets when there is a sensible way,
 * straight otherwise. The same rules as the dashboard's `courierWay.ts`.
 */
internal class CourierWay(private val line: TripLine, private val startDeg: Double, private val start: GeoPoint) {
    val lengthM: Double get() = line.lengthM

    fun pointAt(alongM: Double): GeoPoint {
        val p = line.pointAt(alongM)
        val left = 1 - smooth(alongM / JOIN_M)
        if (left == 0.0) return p
        val first = line.points.first()
        return GeoPoint(lat = p.lat + (start.lat - first.lat) * left, lng = p.lng + (start.lng - first.lng) * left)
    }

    fun headingAt(alongM: Double): Double {
        if (alongM <= 0) return startDeg
        val d = min(lengthM, alongM)
        val facing = bearingDeg(line.pointAt(d - FACING_M), line.pointAt(d + FACING_M))
        val turned = smooth(d / min(JOIN_M, lengthM / 2))
        return normalizeDeg(startDeg + shortestTurnDeg(startDeg, facing) * turned)
    }

    /** The places passed up to [alongM], without the start and the present place. */
    fun passed(alongM: Double): List<GeoPoint> = line.slice(0.0, alongM).drop(1).dropLast(1)

    companion object {
        private fun smooth(x: Double): Double = x.coerceIn(0.0, 1.0).let { it * it * (3 - 2 * it) }

        fun between(streets: StreetRouter?, from: GeoPoint, startDeg: Double, to: GeoPoint): CourierWay {
            val found = streets?.route(from, to)?.takeIf {
                distanceM(from, it.path.first()) <= MAX_OFF_STREET_M &&
                    distanceM(to, it.path.last()) <= MAX_OFF_STREET_M &&
                    it.lengthM in 1.0..(distanceM(from, to) * MAX_DETOUR_FACTOR + MAX_DETOUR_EXTRA_M)
            }
            return CourierWay(TripLine(if (found != null) roundCorners(found.path) else listOf(from, to)), startDeg, from)
        }
    }
}
