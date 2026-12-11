package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** A line along streets that can be measured: where a position is on it and what lies ahead. */
class TripLine(val points: List<GeoPoint>) {
    class Position(val alongM: Double, val offM: Double)

    private val cum = DoubleArray(points.size).also { cum ->
        for (i in 1 until points.size) cum[i] = cum[i - 1] + distanceM(points[i - 1], points[i])
    }

    init {
        require(points.size >= 2) { "A trip needs two points" }
    }

    val lengthM: Double get() = cum.last()

    fun pointAt(alongM: Double): GeoPoint {
        val d = alongM.coerceIn(0.0, lengthM)
        val found = cum.binarySearch(d)
        if (found >= 0) return points[found]
        val hi = (-found - 1).coerceIn(1, points.size - 1)
        val span = cum[hi] - cum[hi - 1]
        return between(points[hi - 1], points[hi], if (span > 0) (d - cum[hi - 1]) / span else 0.0)
    }

    fun locate(position: GeoPoint): Position {
        var best = Position(0.0, Double.MAX_VALUE)
        for (i in 1 until points.size) {
            val hit = projectOnSegment(position, points[i - 1], points[i])
            if (hit.distanceM < best.offM) {
                best = Position(cum[i - 1] + hit.t * (cum[i] - cum[i - 1]), hit.distanceM)
            }
        }
        return best
    }

    /** The part between two distances, with both cut ends; empty when there is none. */
    fun slice(fromM: Double, toM: Double): List<GeoPoint> {
        val from = max(0.0, fromM)
        val to = min(lengthM, toM)
        if (to <= from) return emptyList()
        return buildList {
            add(pointAt(from))
            for (i in points.indices) if (cum[i] > from && cum[i] < to) add(points[i])
            add(pointAt(to))
        }
    }
}

private const val MAX_CUT_M = 16.0
private const val MAX_OFF_STREET_M = 6.0
private const val CURVE_POINTS = 6

/** Rounds the corners of a street path, never further than 6 m from the street's middle. */
fun roundCorners(path: List<GeoPoint>): List<GeoPoint> {
    if (path.size <= 2) return path
    val out = mutableListOf(path.first())
    for (i in 1 until path.size - 1) {
        val corner = path[i]
        val before = distanceM(path[i - 1], corner)
        val after = distanceM(corner, path[i + 1])
        val turn = abs(shortestTurnDeg(bearingDeg(path[i - 1], corner), bearingDeg(corner, path[i + 1])))
        val cut = minOf(
            0.42 * before,
            0.42 * after,
            2 * MAX_OFF_STREET_M / max(0.05, sin(Math.toRadians(turn / 2))),
            MAX_CUT_M,
        )
        if (turn < 5 || cut < 0.8) {
            out += corner
            continue
        }
        val from = between(corner, path[i - 1], cut / before)
        val to = between(corner, path[i + 1], cut / after)
        for (s in 0 until CURVE_POINTS) {
            val t = s / (CURVE_POINTS - 1.0)
            out += between(between(from, corner, t), between(corner, to, t), t)
        }
    }
    out += path.last()
    return out
}
