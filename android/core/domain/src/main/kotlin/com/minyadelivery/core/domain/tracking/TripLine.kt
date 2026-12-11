package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** A polyline with the distance at every point, for "where along the trip" questions. */
class TripLine(val points: List<GeoPoint>) {
    /** Distance in metres at every point; the first is 0. */
    val cum: DoubleArray = DoubleArray(points.size).also { cum ->
        for (i in 1 until points.size) cum[i] = cum[i - 1] + geoDistM(points[i - 1], points[i])
    }
    val lengthM: Double = cum.lastOrNull() ?: 0.0

    fun pointAt(distM: Double): GeoPoint {
        require(points.isNotEmpty()) { "empty line" }
        val d = distM.coerceIn(0.0, lengthM)
        var lo = 0
        var hi = points.size - 1
        while (hi - lo > 1) {
            val mid = (lo + hi) ushr 1
            if (cum[mid] <= d) lo = mid else hi = mid
        }
        val a = points[lo]
        val b = points[hi]
        val span = cum[hi] - cum[lo]
        val f = if (span > 0) (d - cum[lo]) / span else 0.0
        return GeoPoint(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f)
    }

    /** Distance along the line of the point closest to [p], and how far [p] is from it. */
    fun locate(p: GeoPoint): Pair<Double, Double> {
        val mLon = M_PER_DEG_LON_EQUATOR * kotlin.math.cos(Math.toRadians(p.lat))
        var bestOff = Double.POSITIVE_INFINITY
        var bestAlong = 0.0
        for (i in 1 until points.size) {
            val a = points[i - 1]
            val b = points[i]
            val ax = (a.lng - p.lng) * mLon
            val ay = (a.lat - p.lat) * M_PER_DEG_LAT
            val bx = (b.lng - p.lng) * mLon
            val by = (b.lat - p.lat) * M_PER_DEG_LAT
            val dx = bx - ax
            val dy = by - ay
            val l2 = dx * dx + dy * dy
            val t = if (l2 > 0) (-(ax * dx + ay * dy) / l2).coerceIn(0.0, 1.0) else 0.0
            val off = hypot(ax + t * dx, ay + t * dy)
            if (off < bestOff) {
                bestOff = off
                bestAlong = cum[i - 1] + t * (cum[i] - cum[i - 1])
            }
        }
        return bestAlong to (if (bestOff.isFinite()) bestOff else 0.0)
    }

    /** The part between two distances, both cut ends included. Empty when nothing is between them. */
    fun slice(fromM: Double, toM: Double): List<GeoPoint> {
        val from = max(0.0, fromM)
        val to = min(lengthM, toM)
        if (to <= from || points.isEmpty()) return emptyList()
        val out = ArrayList<GeoPoint>()
        out.add(pointAt(from))
        for (i in points.indices) {
            if (cum[i] > from && cum[i] < to) out.add(points[i])
        }
        out.add(pointAt(to))
        return out
    }
}

/**
 * Rounds the corners of a street trip with small curves, each staying within [maxDevM] of the street
 * centre line. Straight parts are kept as they are. Same as the dashboard's `smoothRouteCorners`.
 */
fun smoothRouteCorners(coords: List<GeoPoint>, maxDevM: Double = 6.0, samples: Int = 6): List<GeoPoint> {
    if (coords.size <= 2) return coords
    val out = ArrayList<GeoPoint>()
    out.add(coords.first())
    for (i in 1 until coords.size - 1) {
        val prev = coords[i - 1]
        val cur = coords[i]
        val next = coords[i + 1]
        val l0 = geoDistM(prev, cur)
        val l1 = geoDistM(cur, next)
        if (l0 < 2 || l1 < 2) {
            out.add(cur)
            continue
        }
        val turn = abs(angleDiffDeg(geoBearingDeg(prev, cur), geoBearingDeg(cur, next)))
        if (turn < 5) {
            out.add(cur)
            continue
        }
        val sinHalf = max(0.05, sin(Math.toRadians(turn * 0.5)))
        val d = minOf(0.42 * l0, 0.42 * l1, (2 * maxDevM) / sinHalf, MAX_CUT_M)
        if (d < 0.8) {
            out.add(cur)
            continue
        }
        val f0 = d / l0
        val f1 = d / l1
        val q0 = GeoPoint(cur.lat + (prev.lat - cur.lat) * f0, cur.lng + (prev.lng - cur.lng) * f0)
        val q1 = GeoPoint(cur.lat + (next.lat - cur.lat) * f1, cur.lng + (next.lng - cur.lng) * f1)
        val steps = max(3, samples)
        for (s in 0 until steps) {
            val t = s.toDouble() / (steps - 1)
            val u = 1 - t
            val p = GeoPoint(
                lat = u * u * q0.lat + 2 * u * t * cur.lat + t * t * q1.lat,
                lng = u * u * q0.lng + 2 * u * t * cur.lng + t * t * q1.lng,
            )
            if (geoDistM(out.last(), p) > 0.35) out.add(p)
        }
    }
    out.add(coords.last())
    return out
}

private const val MAX_CUT_M = 16.0
