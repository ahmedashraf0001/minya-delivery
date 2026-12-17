package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val TOWN = GeoPoint(30.51193, 31.34654)

class CourierMotionTest {
    private fun at(ms: Long, eastM: Double, heading: Double = 90.0) =
        CourierSample(ms, TOWN.movedBy(eastM, 0.0), heading)

    private fun CourierMotion.eastM(nowMs: Long) =
        pose(nowMs)!!.point.let { distanceM(TOWN, it) * if (it.lng < TOWN.lng) -1 else 1 }

    @Test
    fun movesBetweenRealPositionsOverTheirRealTime() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0)), 1_000)
        motion.add(listOf(at(4_000, 40.0)), 5_000)
        assertEquals(0.0, motion.eastM(5_000), 0.1)
        assertEquals(20.0, motion.eastM(7_000), 0.1)
        assertEquals(40.0, motion.eastM(9_000), 0.1)
    }

    @Test
    fun neverRunsAheadOfTheNewestPosition() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0), at(2_000, 20.0)), 0)
        assertEquals(20.0, motion.eastM(60_000), 0.1)
        assertFalse(motion.pose(120_000)!!.moving)
    }

    @Test
    fun ignoresLateAndRepeatedPositions() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0), at(4_000, 40.0)), 0)
        motion.eastM(4_000)
        motion.add(listOf(at(2_000, 5.0), at(4_000, 90.0)), 4_000)
        assertEquals(40.0, motion.eastM(9_000), 0.1)
    }

    @Test
    fun appearsAtTheNewPlaceAfterALongSilence() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0)), 0)
        motion.add(listOf(at(120_000, 900.0)), 120_000)
        assertEquals(900.0, motion.eastM(120_000), 0.5)
        assertEquals(1, motion.trail().size)
    }

    @Test
    fun turnsTheShortWay() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0, heading = 350.0), at(2_000, 40.0, heading = 10.0)), 0)
        for (ms in 0L..2_000L step 50) {
            val heading = motion.pose(ms)!!.headingDeg
            assertTrue("$heading", heading >= 349.9 || heading <= 90.1)
        }
        assertEquals("faces the way it rode, not the phone's compass", 90.0, motion.pose(2_000)!!.headingDeg, 0.5)
    }

    @Test
    fun leansIntoABendAndStandsUpAgain() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0, 0.0), at(2_000, 10.0, 80.0), at(6_000, 50.0, 80.0)), 0)
        var strongest = 0.0
        for (ms in 0L..2_000L step 16) strongest = maxOf(strongest, motion.pose(ms)!!.leanDeg)
        assertTrue("$strongest", strongest in 8.0..CourierMotion.MAX_LEAN_DEG)
        for (ms in 2_000L..6_000L step 16) motion.pose(ms)
        assertEquals(0.0, motion.pose(6_000)!!.leanDeg, 0.5)
    }

    @Test
    fun standsStillWhenLostAndMovesAgainWithTheNextPosition() {
        val motion = CourierMotion()
        motion.add(listOf(at(0, 0.0), at(4_000, 40.0)), 0)
        motion.pose(2_000)
        motion.markLost()
        assertTrue(motion.pose(9_000)!!.lost)
        assertEquals(20.0, motion.eastM(9_000), 0.1)
        assertEquals(4_000L, motion.lastSeenMs)
        motion.add(listOf(at(8_000, 60.0)), 9_000)
        assertFalse(motion.pose(9_000)!!.lost)
        assertTrue(motion.eastM(10_000) > 20.5)
    }

    @Test
    fun theTrailIsTheLast300Metres() {
        val motion = CourierMotion()
        motion.add((0..60).map { at(it * 1_000L, it * 10.0) }, 0)
        var ms = 0L
        while (ms < 70_000) motion.pose(ms).also { ms += 100 }
        val trail = motion.trail()
        assertEquals(300.0, trail.zipWithNext { a, b -> distanceM(a, b) }.sum(), 0.5)
        assertEquals(600.0, distanceM(TOWN, trail.last()), 0.5)
    }
}

class StreetRouterTest {
    /** 0 - 1 - 2 in a row, 100 m apart, a way around over 3, and a piece 4 - 5 that leads nowhere. */
    private fun router(oneWay: Boolean): StreetRouter {
        val nodes = listOf(0.0, 100.0, 200.0).map { TOWN.movedBy(it, 0.0) } +
            listOf(TOWN.movedBy(100.0, 100.0), TOWN.movedBy(0.0, -10.0), TOWN.movedBy(20.0, -10.0))
        fun street(a: Int, b: Int, one: Boolean = false): StreetGraph.Street {
            val m = distanceM(nodes[a], nodes[b])
            return StreetGraph.Street(a, b, m, StreetGraph.costOf("residential", m), one)
        }
        return StreetRouter(
            StreetGraph(nodes, listOf(street(0, 1, oneWay), street(1, 2), street(1, 3), street(3, 0), street(4, 5))),
        )
    }

    @Test
    fun takesTheShortWay() {
        val route = router(oneWay = false).route(TOWN.movedBy(200.0, 0.0), TOWN)!!
        assertEquals(200.0, route.lengthM, 1.0)
        assertNull(route.startDoor)
    }

    @Test
    fun goesAroundAOneWayStreet() {
        assertEquals(341.0, router(oneWay = true).route(TOWN.movedBy(200.0, 0.0), TOWN)!!.lengthM, 2.0)
        assertEquals(200.0, router(oneWay = true).route(TOWN, TOWN.movedBy(200.0, 0.0))!!.lengthM, 1.0)
    }

    @Test
    fun aPieceOfStreetThatLeadsNowhereIsNotUsed() {
        val route = router(oneWay = false).route(TOWN.movedBy(10.0, -10.0), TOWN.movedBy(200.0, 0.0))
        val (door, street) = route!!.startDoor!!
        assertEquals(10.0, distanceM(door, street), 0.5)
    }

    @Test
    fun farFromEveryStreetHasNoRoute() {
        assertNull(router(oneWay = false).route(TOWN.movedBy(0.0, 5_000.0), TOWN))
    }

    @Test
    fun realTownHasAWayBetweenAnyTwoPlacesAndItIsNeverAShortcut() {
        val router = StreetRouter(realStreets())
        val places = listOf(TOWN, GeoPoint(30.5125, 31.3465), GeoPoint(30.5050, 31.3420), GeoPoint(30.5180, 31.3550))
        for (a in places) for (b in places) {
            if (a == b) continue
            val route = router.route(a, b)
            assertNotNull("$a to $b", route)
            val onStreets = route!!.path.zipWithNext { p, q -> distanceM(p, q) }.sum()
            assertEquals(route.lengthM, onStreets, route.lengthM * 0.02 + 2)
            assertTrue(onStreets >= distanceM(route.path.first(), route.path.last()) - 1)
            assertTrue("$a to $b is ${route.lengthM}", route.lengthM < 3 * distanceM(a, b) + 300)
        }
    }

    private fun realStreets() = townStreets()
}

internal fun townStreets(): StreetGraph {
    val file = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "map/data/street-graph.json") }.first { it.isFile }
    val json = Json.parseToJsonElement(file.readText()).jsonObject
    val kinds = json.getValue("classes").jsonArray.map { it.jsonPrimitive.content }
    return StreetGraph(
        nodes = json.getValue("nodes").jsonArray.map { n ->
            GeoPoint(lat = n.jsonArray[1].jsonPrimitive.double, lng = n.jsonArray[0].jsonPrimitive.double)
        },
        edges = json.getValue("edges").jsonArray.map { e ->
            val v = e.jsonArray.map { it.jsonPrimitive }
            StreetGraph.Street(
                v[0].int, v[1].int, v[2].double, StreetGraph.costOf(kinds[v[3].int], v[2].double), v[4].int == 1,
            )
        },
    )
}

class CourierOnStreetsTest {
    private val streets = StreetRouter(townStreets())
    private val places = listOf(TOWN, GeoPoint(30.5125, 31.3465), GeoPoint(30.5050, 31.3420), GeoPoint(30.5180, 31.3550))

    @Test
    fun ridesAlongTheStreetsFacingTheWayItMoves() {
        for (to in places.drop(1)) {
            val path = TripLine(streets.route(places.first(), to)!!.path)
            val motion = CourierMotion().apply { streets = this@CourierOnStreetsTest.streets }
            // A position every 60 m, as a phone sends them, with a compass that always says north.
            val seen = (0..(path.lengthM / 60).toInt()).map { CourierSample(it * 10_000L, path.pointAt(it * 60.0), 0.0, 6.0) }
            motion.add(seen, 0)
            var before = motion.pose(0)!!
            var sideways = 0
            var moves = 0
            for (ms in 200L..seen.last().atMs step 200) {
                val now = motion.pose(ms)!!
                assertTrue(streets.nearest(now.point)!!.offM < 8)
                if (ms > 4_000 && distanceM(before.point, now.point) > 0.3) {
                    moves++
                    val moved = bearingDeg(before.point, now.point)
                    if (kotlin.math.abs(shortestTurnDeg(moved, now.headingDeg)) > 45) sideways++
                }
                before = now
            }
            assertTrue("$sideways of $moves", moves > 20 && sideways < moves * 0.05)
        }
    }

    @Test
    fun doesNotShakeWithSmallErrorsWhileStanding() {
        val motion = CourierMotion().apply { streets = this@CourierOnStreetsTest.streets }
        motion.add(listOf(CourierSample(0, TOWN, 0.0, 0.0)), 0)
        val parked = motion.pose(0)!!
        motion.add(listOf(CourierSample(5_000, parked.point.movedBy(9.0, -6.0), 200.0, 0.0)), 5_000)
        for (ms in 5_000L..10_000L step 500) assertEquals(parked, motion.pose(ms))
        assertFalse(motion.pose(10_000)!!.moving)
    }
}

class TripAndCameraTest {
    private val corner = listOf(TOWN, TOWN.movedBy(200.0, 0.0), TOWN.movedBy(200.0, 200.0))
    private val frame = MapFrame(width = 400.0, height = 800.0, coveredTop = 0.0, coveredBottom = 300.0)

    @Test
    fun roundedCornersStayOnTheStreet() {
        val street = TripLine(corner)
        val rounded = roundCorners(corner)
        assertTrue(rounded.size > corner.size)
        assertTrue(rounded.all { street.locate(it).offM <= 6.1 })
    }

    @Test
    fun progressGoesOnWhenTheWayIsWorkedOutAgain() {
        val first = CourierTrip(corner.last(), TripLine(corner), null, doneBeforeM = 0.0)
        val here = TOWN.movedBy(100.0, 0.0)
        assertEquals(0.25, first.progress(here), 0.01)
        val again = CourierTrip(corner.last(), TripLine(listOf(here) + corner.drop(1)), null, first.coveredM(here))
        assertEquals(first.progress(here), again.progress(here), 0.01)
        assertFalse(first.isLeftBy(TOWN.movedBy(100.0, 50.0)))
        assertTrue(first.isLeftBy(TOWN.movedBy(100.0, 70.0)))
    }

    @Test
    fun minutesComeFromTheServersSpeed() {
        assertEquals(6, CourierTrip.minutes(2_000.0, speedKmh = 20.0))
        assertEquals(1, CourierTrip.minutes(5.0, speedKmh = 20.0))
    }

    /** Where a place appears, from the top left corner of the map. */
    private fun CameraPose.screen(p: GeoPoint): Pair<Double, Double> {
        val m = metresPerPoint(center.lat, zoom)
        val x = distanceM(center, GeoPoint(center.lat, p.lng)) * (if (p.lng < center.lng) -1 else 1)
        val y = distanceM(center, GeoPoint(p.lat, center.lng)) * (if (p.lat > center.lat) -1 else 1)
        return frame.width / 2 + x / m to frame.height / 2 + y / m
    }

    @Test
    fun theWholeTripIsVisibleAboveTheSheet() {
        val pose = poseShowing(corner, frame)
        for (p in corner) {
            val (x, y) = pose.screen(p)
            assertTrue("$x", x in 47.0..353.0)
            assertTrue("$y", y in 47.0..453.0)
        }
    }

    @Test
    fun theCourierStaysInTheFreePartWhileFollowed() {
        val camera = FollowCamera(poseShowing(corner, frame))
        val courier = CourierPose(TOWN, headingDeg = 0.0, leanDeg = 0.0, lost = false, moving = true)
        camera.follow(nowMs = 0, reducedMotion = false)
        var last = camera.pose
        for (ms in 16L..3_000L step 16) {
            val pose = camera.step(ms, courier, frame)
            assertTrue("zoom jumps at $ms", abs(pose.zoom - last.zoom) < 0.1)
            last = pose
        }
        assertEquals(FollowCamera.Mode.FOLLOWING, camera.mode)
        val (x, y) = last.screen(TOWN)
        assertEquals(200.0, x, 1.0)
        assertTrue("$y", y in 250.0..400.0)
    }

    @Test
    fun aTouchedMapStaysWhereItIs() {
        val start = poseShowing(corner, frame)
        val camera = FollowCamera(start)
        camera.follow(0, reducedMotion = true)
        camera.hold(start)
        assertEquals(start, camera.step(5_000, CourierPose(TOWN, 0.0, 0.0, false, true), frame))
    }
}
