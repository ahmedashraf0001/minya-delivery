package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/**
 * The town's streets, as in `map/data/street-graph.json`. Same rules as the dashboard's
 * `dashboard/src/features/map/streetRouter.ts`, so both draw the same trip.
 */
class StreetGraph(
    val classes: List<String>,
    /** Longitudes of the nodes. */
    val nodeLng: DoubleArray,
    /** Latitudes of the nodes. */
    val nodeLat: DoubleArray,
    val edgeFrom: IntArray,
    val edgeTo: IntArray,
    val edgeLengthM: DoubleArray,
    val edgeClass: IntArray,
    /** True when the edge may only be driven from [edgeFrom] to [edgeTo]. */
    val edgeOneWay: BooleanArray,
) {
    init {
        require(nodeLng.size == nodeLat.size) { "node arrays differ" }
        val n = edgeFrom.size
        require(edgeTo.size == n && edgeLengthM.size == n && edgeClass.size == n && edgeOneWay.size == n) {
            "edge arrays differ"
        }
        for (i in 0 until n) {
            require(edgeFrom[i] in nodeLng.indices && edgeTo[i] in nodeLng.indices) { "edge $i points outside" }
        }
    }

    val nodeCount: Int get() = nodeLng.size
    val edgeCount: Int get() = edgeFrom.size
}

data class StreetRoute(
    /** From the courier's street to the destination's street, along streets. */
    val path: List<GeoPoint>,
    /** Short straight piece from the start to its street, when longer than 3 m. */
    val startConnector: Pair<GeoPoint, GeoPoint>?,
    /** Short straight piece from the street to the door, when longer than 3 m. */
    val endConnector: Pair<GeoPoint, GeoPoint>?,
    val distanceM: Double,
)

class StreetRouter(private val graph: StreetGraph) {

    private class Link(val to: Int, val distM: Double, val weight: Double)

    private class Snap(
        val edge: Int,
        val u: Int,
        val v: Int,
        val oneWay: Boolean,
        val t: Double,
        val edgeDistM: Double,
        val edgeWeight: Double,
        val lng: Double,
        val lat: Double,
        val distM: Double,
    )

    private val forward: Array<MutableList<Link>> = Array(graph.nodeCount) { mutableListOf() }
    private val backward: Array<MutableList<Link>> = Array(graph.nodeCount) { mutableListOf() }
    private val edgeWeight = DoubleArray(graph.edgeCount)
    private val grid = HashMap<Long, MutableList<Int>>()
    private val connected: BooleanArray

    init {
        val multipliers = graph.classes.map { CLASS_WEIGHT[it] ?: DEFAULT_CLASS_WEIGHT }
        for (i in 0 until graph.edgeCount) {
            val u = graph.edgeFrom[i]
            val v = graph.edgeTo[i]
            val len = graph.edgeLengthM[i]
            val w = len * (multipliers.getOrNull(graph.edgeClass[i]) ?: DEFAULT_CLASS_WEIGHT)
            edgeWeight[i] = w
            forward[u].add(Link(v, len, w))
            backward[v].add(Link(u, len, w))
            if (!graph.edgeOneWay[i]) {
                forward[v].add(Link(u, len, w))
                backward[u].add(Link(v, len, w))
            }
            val minX = cell(min(graph.nodeLng[u], graph.nodeLng[v]))
            val maxX = cell(max(graph.nodeLng[u], graph.nodeLng[v]))
            val minY = cell(min(graph.nodeLat[u], graph.nodeLat[v]))
            val maxY = cell(max(graph.nodeLat[u], graph.nodeLat[v]))
            for (gx in minX..maxX) {
                for (gy in minY..maxY) {
                    grid.getOrPut(key(gx, gy)) { mutableListOf() }.add(i)
                }
            }
        }
        connected = largestStronglyConnected()
    }

    /** Street trip from [from] to [to], or null when either is more than 250 m from a usable street. */
    fun route(from: GeoPoint, to: GeoPoint): StreetRoute? {
        if (graph.nodeCount == 0 || graph.edgeCount == 0) return null
        val s = snap(from) ?: return null
        val e = snap(to) ?: return null

        val startConnector = if (s.distM > DOOR_CONNECTOR_MIN_M) from to GeoPoint(s.lat, s.lng) else null
        val endConnector = if (e.distM > DOOR_CONNECTOR_MIN_M) GeoPoint(e.lat, e.lng) to to else null

        val n = graph.nodeCount
        val goal = n
        val g = DoubleArray(n + 1) { Double.POSITIVE_INFINITY }
        val dist = DoubleArray(n + 1) { Double.POSITIVE_INFINITY }
        val prev = IntArray(n + 1) { NONE }
        val closed = BooleanArray(n + 1)
        val heap = MinHeap()

        fun heuristic(node: Int): Double =
            geoDistM(graph.nodeLng[node], graph.nodeLat[node], e.lng, e.lat) * MIN_CLASS_WEIGHT

        if (s.edge == e.edge && (!s.oneWay || s.t <= e.t + EPS)) {
            val dt = abs(e.t - s.t)
            g[goal] = dt * s.edgeWeight
            dist[goal] = dt * s.edgeDistM
            prev[goal] = START
            heap.push(goal, g[goal])
        }

        fun seed(node: Int, weight: Double, d: Double) {
            if (weight < g[node]) {
                g[node] = weight
                dist[node] = d
                prev[node] = START
                heap.push(node, weight + heuristic(node))
            }
        }
        seed(s.v, (1 - s.t) * s.edgeWeight, (1 - s.t) * s.edgeDistM)
        if (!s.oneWay || s.t <= EPS) seed(s.u, s.t * s.edgeWeight, s.t * s.edgeDistM)

        val goalFromUWeight = e.t * e.edgeWeight
        val goalFromUDist = e.t * e.edgeDistM
        val goalFromVWeight =
            if (!e.oneWay || e.t >= 1 - EPS) (1 - e.t) * e.edgeWeight else Double.POSITIVE_INFINITY
        val goalFromVDist = (1 - e.t) * e.edgeDistM

        fun reachGoal(from: Int, addWeight: Double, addDist: Double) {
            val ng = g[from] + addWeight
            if (ng < g[goal]) {
                g[goal] = ng
                dist[goal] = dist[from] + addDist
                prev[goal] = from
                heap.push(goal, ng)
            }
        }

        while (heap.isNotEmpty()) {
            val u = heap.pop()
            if (closed[u]) continue
            closed[u] = true
            if (u == goal) break
            if (u == e.u) reachGoal(u, goalFromUWeight, goalFromUDist)
            if (u == e.v && goalFromVWeight.isFinite()) reachGoal(u, goalFromVWeight, goalFromVDist)
            for (link in forward[u]) {
                if (closed[link.to]) continue
                val ng = g[u] + link.weight
                if (ng < g[link.to]) {
                    g[link.to] = ng
                    dist[link.to] = dist[u] + link.distM
                    prev[link.to] = u
                    heap.push(link.to, ng + heuristic(link.to))
                }
            }
        }

        if (prev[goal] == NONE) return null

        val middle = ArrayList<Int>()
        var cur = prev[goal]
        while (cur >= 0) {
            middle.add(cur)
            cur = prev[cur]
        }
        middle.reverse()

        val path = ArrayList<GeoPoint>(middle.size + 2)
        fun append(lng: Double, lat: Double) {
            val last = path.lastOrNull()
            if (last == null || geoDistM(last.lng, last.lat, lng, lat) > 0.25) path.add(GeoPoint(lat, lng))
        }
        append(s.lng, s.lat)
        for (node in middle) append(graph.nodeLng[node], graph.nodeLat[node])
        append(e.lng, e.lat)
        if (path.size == 1) path.add(GeoPoint(e.lat, e.lng))

        return StreetRoute(
            path = path,
            startConnector = startConnector,
            endConnector = endConnector,
            distanceM = round(dist[goal] * 10) / 10,
        )
    }

    private fun snap(p: GeoPoint): Snap? {
        val gx = cell(p.lng)
        val gy = cell(p.lat)
        val checked = HashSet<Int>()
        var best: Snap? = null
        for (dx in -1..1) {
            for (dy in -1..1) {
                val list = grid[key(gx + dx, gy + dy)] ?: continue
                for (edge in list) {
                    if (!checked.add(edge)) continue
                    val u = graph.edgeFrom[edge]
                    val v = graph.edgeTo[edge]
                    if (!connected[u] || !connected[v]) continue
                    val proj = project(p, u, v)
                    if (proj.distM <= MAX_SNAP_DIST_M && (best == null || proj.distM < best.distM)) {
                        best = Snap(
                            edge = edge,
                            u = u,
                            v = v,
                            oneWay = graph.edgeOneWay[edge],
                            t = proj.t,
                            edgeDistM = graph.edgeLengthM[edge],
                            edgeWeight = edgeWeight[edge],
                            lng = proj.lng,
                            lat = proj.lat,
                            distM = proj.distM,
                        )
                    }
                }
            }
        }
        return best
    }

    private class Projection(val t: Double, val lng: Double, val lat: Double, val distM: Double)

    private fun project(p: GeoPoint, u: Int, v: Int): Projection {
        val mLon = M_PER_DEG_LON_EQUATOR * cos(Math.toRadians(p.lat))
        val ax = (graph.nodeLng[u] - p.lng) * mLon
        val ay = (graph.nodeLat[u] - p.lat) * M_PER_DEG_LAT
        val bx = (graph.nodeLng[v] - p.lng) * mLon
        val by = (graph.nodeLat[v] - p.lat) * M_PER_DEG_LAT
        val dx = bx - ax
        val dy = by - ay
        val l2 = dx * dx + dy * dy
        val t = if (l2 > 0) (-(ax * dx + ay * dy) / l2).coerceIn(0.0, 1.0) else 0.0
        return Projection(
            t = t,
            lng = graph.nodeLng[u] + (graph.nodeLng[v] - graph.nodeLng[u]) * t,
            lat = graph.nodeLat[u] + (graph.nodeLat[v] - graph.nodeLat[u]) * t,
            distM = hypot(ax + t * dx, ay + t * dy),
        )
    }

    private fun reach(seed: Int, links: Array<MutableList<Link>>): BooleanArray {
        val seen = BooleanArray(links.size)
        val stack = ArrayDeque<Int>()
        stack.addLast(seed)
        seen[seed] = true
        while (stack.isNotEmpty()) {
            for (link in links[stack.removeLast()]) {
                if (!seen[link.to]) {
                    seen[link.to] = true
                    stack.addLast(link.to)
                }
            }
        }
        return seen
    }

    /** The largest set of nodes that can all reach each other, respecting one-way streets. */
    private fun largestStronglyConnected(): BooleanArray {
        val n = graph.nodeCount
        val done = BooleanArray(n)
        var best = BooleanArray(n)
        var bestSize = 0
        for (seed in 0 until n) {
            if (done[seed]) continue
            val there = reach(seed, forward)
            val back = reach(seed, backward)
            var size = 0
            for (i in 0 until n) {
                there[i] = there[i] && back[i]
                if (there[i]) {
                    done[i] = true
                    size++
                }
            }
            if (size > bestSize) {
                best = there
                bestSize = size
            }
            if (bestSize * 2 > n) break
        }
        return best
    }

    private class MinHeap {
        private var nodes = IntArray(64)
        private var keys = DoubleArray(64)
        private var size = 0

        fun isNotEmpty() = size > 0

        fun push(node: Int, f: Double) {
            if (size == nodes.size) {
                nodes = nodes.copyOf(size * 2)
                keys = keys.copyOf(size * 2)
            }
            var i = size++
            nodes[i] = node
            keys[i] = f
            while (i > 0) {
                val p = (i - 1) shr 1
                if (keys[p] <= keys[i]) break
                swap(i, p)
                i = p
            }
        }

        fun pop(): Int {
            val top = nodes[0]
            size--
            if (size > 0) {
                nodes[0] = nodes[size]
                keys[0] = keys[size]
                var i = 0
                while (true) {
                    val l = 2 * i + 1
                    val r = l + 1
                    var s = i
                    if (l < size && keys[l] < keys[s]) s = l
                    if (r < size && keys[r] < keys[s]) s = r
                    if (s == i) break
                    swap(i, s)
                    i = s
                }
            }
            return top
        }

        private fun swap(a: Int, b: Int) {
            val n = nodes[a]
            nodes[a] = nodes[b]
            nodes[b] = n
            val k = keys[a]
            keys[a] = keys[b]
            keys[b] = k
        }
    }

    private companion object {
        const val MAX_SNAP_DIST_M = 250.0
        const val DOOR_CONNECTOR_MIN_M = 3.0
        const val CELL_DEG = 0.002
        const val EPS = 1e-9
        const val NONE = -1
        const val START = -2
        const val DEFAULT_CLASS_WEIGHT = 1.05
        const val MIN_CLASS_WEIGHT = 0.85
        val CLASS_WEIGHT = mapOf(
            "primary" to 0.85,
            "secondary" to 0.9,
            "tertiary" to 0.95,
            "residential" to 1.05,
            "service" to 1.35,
        )

        fun cell(deg: Double): Int = floor(deg / CELL_DEG).toInt()
        fun key(x: Int, y: Int): Long = (x.toLong() shl 32) or (y.toLong() and 0xffffffffL)
    }
}

internal const val M_PER_DEG_LAT = 111_132.0
internal const val M_PER_DEG_LON_EQUATOR = 111_320.0

/** Distance in metres between two nearby points (flat approximation, fine inside one town). */
fun geoDistM(aLng: Double, aLat: Double, bLng: Double, bLat: Double): Double {
    val mLon = M_PER_DEG_LON_EQUATOR * cos(Math.toRadians((aLat + bLat) * 0.5))
    return hypot((bLng - aLng) * mLon, (bLat - aLat) * M_PER_DEG_LAT)
}

fun geoDistM(a: GeoPoint, b: GeoPoint): Double = geoDistM(a.lng, a.lat, b.lng, b.lat)

/** Bearing from [a] to [b], 0 north, clockwise, 0 until 360. */
fun geoBearingDeg(a: GeoPoint, b: GeoPoint): Double {
    val mLon = M_PER_DEG_LON_EQUATOR * cos(Math.toRadians((a.lat + b.lat) * 0.5))
    val deg = Math.toDegrees(kotlin.math.atan2((b.lng - a.lng) * mLon, (b.lat - a.lat) * M_PER_DEG_LAT))
    return ((deg % 360) + 360) % 360
}

/** Signed smallest turn from [from] to [to], in -180 until 180. */
fun angleDiffDeg(from: Double, to: Double): Double = ((to - from + 540) % 360) - 180
