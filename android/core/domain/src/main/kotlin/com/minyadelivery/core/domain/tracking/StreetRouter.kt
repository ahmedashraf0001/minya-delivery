package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import java.util.PriorityQueue
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** The town's streets as map/scripts/build-graph.mjs writes them. */
class StreetGraph(val nodes: List<GeoPoint>, val edges: List<Street>) {
    /** [cost] is the length weighted by how pleasant the kind of street is; smaller is better. */
    class Street(val from: Int, val to: Int, val lengthM: Double, val cost: Double, val oneWay: Boolean)

    companion object {
        private val KIND_COST = mapOf(
            "primary" to 0.85,
            "secondary" to 0.9,
            "tertiary" to 0.95,
            "residential" to 1.05,
            "service" to 1.35,
        )
        internal const val LOWEST_COST = 0.85

        fun costOf(kind: String, lengthM: Double): Double = lengthM * (KIND_COST[kind] ?: 1.05)
    }
}

/** [path] follows streets only. The last metres to a door are in [startDoor] and [endDoor]. */
class StreetRoute(
    val path: List<GeoPoint>,
    val startDoor: Pair<GeoPoint, GeoPoint>?,
    val endDoor: Pair<GeoPoint, GeoPoint>?,
    val lengthM: Double,
)

/** Finds the way by street (A*), respecting one-way streets. Safe to use from any thread. */
class StreetRouter(private val graph: StreetGraph) {
    private class Link(val to: Int, val lengthM: Double, val cost: Double)

    private class Snap(val edge: Int, val t: Double, val point: GeoPoint, val distanceM: Double)

    private val links = List(graph.nodes.size) { mutableListOf<Link>() }
    private val backLinks = List(graph.nodes.size) { mutableListOf<Link>() }
    private val edgesByCell = HashMap<Long, MutableList<Int>>()
    private val connected: BooleanArray

    init {
        graph.edges.forEachIndexed { index, e ->
            links[e.from] += Link(e.to, e.lengthM, e.cost)
            backLinks[e.to] += Link(e.from, e.lengthM, e.cost)
            if (!e.oneWay) {
                links[e.to] += Link(e.from, e.lengthM, e.cost)
                backLinks[e.from] += Link(e.to, e.lengthM, e.cost)
            }
            val a = graph.nodes[e.from]
            val b = graph.nodes[e.to]
            for (x in cell(min(a.lng, b.lng))..cell(max(a.lng, b.lng))) {
                for (y in cell(min(a.lat, b.lat))..cell(max(a.lat, b.lat))) {
                    edgesByCell.getOrPut(cellKey(x, y)) { mutableListOf() } += index
                }
            }
        }
        connected = largestConnectedPart()
    }

    private fun cell(deg: Double): Int = floor(deg / CELL_DEG).toInt()

    private fun cellKey(x: Int, y: Int): Long = (x.toLong() shl 32) or (y.toLong() and 0xffffffffL)

    private fun reach(seed: Int, along: List<List<Link>>): BooleanArray {
        val seen = BooleanArray(along.size)
        val open = ArrayDeque(listOf(seed))
        seen[seed] = true
        while (open.isNotEmpty()) {
            for (link in along[open.removeLast()]) {
                if (!seen[link.to]) {
                    seen[link.to] = true
                    open += link.to
                }
            }
        }
        return seen
    }

    /** The junctions that can all reach each other: positions snap only to their streets, so a way exists. */
    private fun largestConnectedPart(): BooleanArray {
        val count = links.size
        val done = BooleanArray(count)
        var best = BooleanArray(count)
        var bestSize = 0
        for (seed in 0 until count) {
            if (done[seed]) continue
            val there = reach(seed, links)
            val back = reach(seed, backLinks)
            var size = 0
            for (i in 0 until count) {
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
            if (bestSize * 2 > count) break
        }
        return best
    }

    private fun snap(p: GeoPoint): Snap? {
        var best: Snap? = null
        for (x in cell(p.lng) - 1..cell(p.lng) + 1) {
            for (y in cell(p.lat) - 1..cell(p.lat) + 1) {
                for (index in edgesByCell[cellKey(x, y)].orEmpty()) {
                    val e = graph.edges[index]
                    if (!connected[e.from] || !connected[e.to]) continue
                    val hit = projectOnSegment(p, graph.nodes[e.from], graph.nodes[e.to])
                    if (hit.distanceM <= (best?.distanceM ?: MAX_SNAP_M)) {
                        best = Snap(index, hit.t, hit.point, hit.distanceM)
                    }
                }
            }
        }
        return best
    }

    /** The closest street to a place, with its two ends. */
    class Nearest(val point: GeoPoint, val from: GeoPoint, val to: GeoPoint, val offM: Double)

    fun nearest(at: GeoPoint): Nearest? = snap(at)?.let {
        val edge = graph.edges[it.edge]
        Nearest(it.point, graph.nodes[edge.from], graph.nodes[edge.to], it.distanceM)
    }

    /** Null when either place is further than 250 m from any street of the town. */
    fun route(from: GeoPoint, to: GeoPoint): StreetRoute? {
        val start = snap(from) ?: return null
        val end = snap(to) ?: return null
        val startEdge = graph.edges[start.edge]
        val endEdge = graph.edges[end.edge]
        val goal = graph.nodes.size
        val cost = DoubleArray(goal + 1) { Double.MAX_VALUE }
        val length = DoubleArray(goal + 1)
        val previous = IntArray(goal + 1) { NONE }
        val closed = BooleanArray(goal + 1)
        val open = PriorityQueue<Pair<Int, Double>>(compareBy { it.second })

        fun offer(node: Int, via: Int, newCost: Double, newLength: Double) {
            if (closed[node] || newCost >= cost[node]) return
            cost[node] = newCost
            length[node] = newLength
            previous[node] = via
            val ahead = if (node == goal) 0.0 else distanceM(graph.nodes[node], end.point) * StreetGraph.LOWEST_COST
            open += node to newCost + ahead
        }

        if (start.edge == end.edge && (!startEdge.oneWay || start.t <= end.t)) {
            val part = kotlin.math.abs(end.t - start.t)
            offer(goal, START, part * startEdge.cost, part * startEdge.lengthM)
        }
        offer(startEdge.to, START, (1 - start.t) * startEdge.cost, (1 - start.t) * startEdge.lengthM)
        if (!startEdge.oneWay || start.t == 0.0) {
            offer(startEdge.from, START, start.t * startEdge.cost, start.t * startEdge.lengthM)
        }

        while (true) {
            val node = open.poll()?.first ?: return null
            if (closed[node]) continue
            if (node == goal) break
            closed[node] = true
            if (node == endEdge.from) {
                offer(goal, node, cost[node] + end.t * endEdge.cost, length[node] + end.t * endEdge.lengthM)
            }
            if (node == endEdge.to && (!endEdge.oneWay || end.t == 1.0)) {
                val rest = 1 - end.t
                offer(goal, node, cost[node] + rest * endEdge.cost, length[node] + rest * endEdge.lengthM)
            }
            for (link in links[node]) offer(link.to, node, cost[node] + link.cost, length[node] + link.lengthM)
        }

        val middle = generateSequence(previous[goal]) { previous[it] }.takeWhile { it >= 0 }.toList().asReversed()
        val path = mutableListOf(start.point)
        for (point in middle.map(graph.nodes::get) + end.point) {
            if (distanceM(path.last(), point) > 0.25) path += point
        }
        if (path.size == 1) path += end.point
        return StreetRoute(
            path = path,
            startDoor = (from to start.point).takeIf { start.distanceM > DOOR_MIN_M },
            endDoor = (end.point to to).takeIf { end.distanceM > DOOR_MIN_M },
            lengthM = length[goal],
        )
    }

    private companion object {
        const val CELL_DEG = 0.002
        const val MAX_SNAP_M = 250.0
        const val DOOR_MIN_M = 3.0
        const val NONE = -1
        const val START = -2
    }
}
