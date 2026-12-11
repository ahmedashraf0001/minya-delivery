package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StreetRouterTest {

    /**
     * A square block, 0.001 degrees a side:
     *   3 --- 2
     *   |     |
     *   0 --- 1
     * The edge 1 -> 2 is one-way upwards.
     */
    private fun square(oneWayUp: Boolean = true): StreetGraph {
        val lng = doubleArrayOf(31.340, 31.341, 31.341, 31.340)
        val lat = doubleArrayOf(30.510, 30.510, 30.511, 30.511)
        val from = intArrayOf(0, 1, 2, 3)
        val to = intArrayOf(1, 2, 3, 0)
        val len = DoubleArray(4) { i -> geoDistM(lng[from[i]], lat[from[i]], lng[to[i]], lat[to[i]]) }
        return StreetGraph(
            classes = listOf("residential"),
            nodeLng = lng,
            nodeLat = lat,
            edgeFrom = from,
            edgeTo = to,
            edgeLengthM = len,
            edgeClass = IntArray(4),
            edgeOneWay = booleanArrayOf(false, oneWayUp, false, false),
        )
    }

    @Test
    fun routesAlongStreetsAndReportsTheirLength() {
        val router = StreetRouter(square(oneWayUp = false))
        val route = router.route(GeoPoint(30.510, 31.3400), GeoPoint(30.511, 31.341))
        assertNotNull(route)
        route!!
        val side = geoDistM(31.340, 30.510, 31.341, 30.510)
        val up = geoDistM(31.341, 30.510, 31.341, 30.511)
        assertEquals(side + up, route.distanceM, 1.0)
        assertEquals(GeoPoint(30.510, 31.340), route.path.first())
        assertEquals(GeoPoint(30.511, 31.341), route.path.last())
    }

    @Test
    fun neverDrivesAgainstAOneWayStreet() {
        val router = StreetRouter(square(oneWayUp = true))
        // From the top right corner down to the bottom right: 2 -> 1 is forbidden, so it goes round.
        val route = router.route(GeoPoint(30.511, 31.341), GeoPoint(30.510, 31.341))!!
        val up = geoDistM(31.341, 30.510, 31.341, 30.511)
        assertTrue("went round, ${route.distanceM} m", route.distanceM > up * 2.5)
    }

    @Test
    fun aPlaceFarFromAnyStreetHasNoTrip() {
        val router = StreetRouter(square())
        assertNull(router.route(GeoPoint(30.510, 31.340), GeoPoint(30.530, 31.360)))
    }

    @Test
    fun aDoorAwayFromTheStreetGetsAConnector() {
        val router = StreetRouter(square(oneWayUp = false))
        val door = GeoPoint(30.5101, 31.3405) // about 11 m north of the bottom street
        val route = router.route(GeoPoint(30.510, 31.340), door)!!
        assertNotNull(route.endConnector)
        assertEquals(door, route.endConnector!!.second)
    }

    @Test
    fun theTownsRealStreetGraphRoutesAcrossTown() {
        val file = listOf("../../map/data/street-graph.json", "../../../map/data/street-graph.json")
            .map(::File).firstOrNull { it.isFile }
        assertNotNull("map/data/street-graph.json not found", file)
        file!!
        val root = Json.parseToJsonElement(file.readText()) as JsonObject
        val nodes = root["nodes"]!!.jsonArray
        val edges = root["edges"]!!.jsonArray
        val graph = StreetGraph(
            classes = root["classes"]!!.jsonArray.map { it.jsonPrimitive.content },
            nodeLng = DoubleArray(nodes.size) { (nodes[it] as JsonArray)[0].jsonPrimitive.double },
            nodeLat = DoubleArray(nodes.size) { (nodes[it] as JsonArray)[1].jsonPrimitive.double },
            edgeFrom = IntArray(edges.size) { (edges[it] as JsonArray)[0].jsonPrimitive.int },
            edgeTo = IntArray(edges.size) { (edges[it] as JsonArray)[1].jsonPrimitive.int },
            edgeLengthM = DoubleArray(edges.size) { (edges[it] as JsonArray)[2].jsonPrimitive.double },
            edgeClass = IntArray(edges.size) { (edges[it] as JsonArray)[3].jsonPrimitive.int },
            edgeOneWay = BooleanArray(edges.size) { (edges[it] as JsonArray)[4].jsonPrimitive.int == 1 },
        )
        val router = StreetRouter(graph)
        val center = GeoPoint(30.51193, 31.34654)
        val east = GeoPoint(30.5135, 31.3520)
        val route = router.route(center, east)!!
        val straight = geoDistM(center, east)
        assertTrue("street trip ${route.distanceM} m vs straight $straight m", route.distanceM >= straight * 0.95)
        assertTrue(route.distanceM < straight * 3)
    }
}
