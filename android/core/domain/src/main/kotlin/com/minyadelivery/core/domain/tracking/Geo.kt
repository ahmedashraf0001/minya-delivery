package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot

private const val METRES_PER_LAT_DEG = 111_132.0
private const val METRES_PER_LNG_DEG_AT_EQUATOR = 111_320.0

internal fun metresPerLngDeg(lat: Double): Double = METRES_PER_LNG_DEG_AT_EQUATOR * cos(Math.toRadians(lat))

/** Flat-earth distance: exact enough inside one town. */
fun distanceM(a: GeoPoint, b: GeoPoint): Double =
    hypot((b.lng - a.lng) * metresPerLngDeg((a.lat + b.lat) / 2), (b.lat - a.lat) * METRES_PER_LAT_DEG)

/** Clockwise from north, 0 to 360. */
fun bearingDeg(a: GeoPoint, b: GeoPoint): Double {
    val east = (b.lng - a.lng) * metresPerLngDeg((a.lat + b.lat) / 2)
    val north = (b.lat - a.lat) * METRES_PER_LAT_DEG
    return normalizeDeg(Math.toDegrees(atan2(east, north)))
}

fun normalizeDeg(deg: Double): Double = ((deg % 360) + 360) % 360

/** The short way from one heading to another, -180 to 180. */
fun shortestTurnDeg(from: Double, to: Double): Double = normalizeDeg(to - from + 180) - 180

fun GeoPoint.movedBy(eastM: Double, northM: Double): GeoPoint =
    GeoPoint(lat = lat + northM / METRES_PER_LAT_DEG, lng = lng + eastM / metresPerLngDeg(lat))

internal fun between(a: GeoPoint, b: GeoPoint, f: Double): GeoPoint =
    GeoPoint(lat = a.lat + (b.lat - a.lat) * f, lng = a.lng + (b.lng - a.lng) * f)

internal class Projection(val t: Double, val point: GeoPoint, val distanceM: Double)

/** The point of the segment a-b that is closest to [p]. */
internal fun projectOnSegment(p: GeoPoint, a: GeoPoint, b: GeoPoint): Projection {
    val mLng = metresPerLngDeg(p.lat)
    val ax = (a.lng - p.lng) * mLng
    val ay = (a.lat - p.lat) * METRES_PER_LAT_DEG
    val dx = (b.lng - a.lng) * mLng
    val dy = (b.lat - a.lat) * METRES_PER_LAT_DEG
    val l2 = dx * dx + dy * dy
    val t = if (l2 > 0) (-(ax * dx + ay * dy) / l2).coerceIn(0.0, 1.0) else 0.0
    return Projection(t, between(a, b, t), hypot(ax + t * dx, ay + t * dy))
}
