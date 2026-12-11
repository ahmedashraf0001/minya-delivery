package com.minyadelivery.core.domain.courier

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CourierFix
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CourierLocationBatcherTest {

    private fun fix(atMs: Long, lat: Double = 30.5, lng: Double = 31.3, bearing: Int = 90, speed: Double = 5.5, acc: Int = 6) =
        CourierFix(atMs, GeoPoint(lat, lng), bearing, speed, acc)

    @Test
    fun encodesTheProtocolsIntegerPoints() {
        val b = CourierLocationBatcher()
        b.add(fix(10_000, lat = 30.511930, lng = 31.346540, bearing = 359, speed = 5.55, acc = 6))
        b.add(fix(12_000, lat = 30.512, lng = 31.3466, bearing = 360, speed = 0.0, acc = 5))
        val frame = b.frameNow(nowMs = 12_500, busy = true)!!
        assertEquals(
            """{"t":"loc","s":1,"ts":10000,"st":"busy","p":[[0,30511930,31346540,359,56,6],[2000,30512000,31346600,0,0,5]]}""",
            frame.json,
        )
        assertEquals(2, frame.pointCount)
        assertNull("nothing left after a frame", b.frameNow(13_000, busy = true))
    }

    @Test
    fun keepsOneSamplePerSampleIntervalNewestWins() {
        val b = CourierLocationBatcher(LocationCadence(sampleMs = 2_000))
        b.add(fix(1_000, lat = 30.1))
        b.add(fix(1_500, lat = 30.2))
        b.add(fix(2_900, lat = 30.3))
        b.add(fix(3_100, lat = 30.4))
        b.add(fix(3_100, lat = 99.0)) // not newer: ignored
        val json = b.frameNow(4_000, busy = false)!!.json
        assertTrue(json.contains("[0,30300000"))
        assertTrue(json.contains("[200,30400000"))
        assertFalse(json.contains("30100000"))
        assertTrue(json.contains("\"st\":\"free\""))
    }

    @Test
    fun neverPutsMoreThanTwentyPointsInAFrame() {
        val b = CourierLocationBatcher(LocationCadence(sampleMs = 1_000))
        for (i in 0 until 30) b.add(fix(i * 1_000L, lat = 30.0 + i * 0.001))
        val frame = b.frameNow(40_000, busy = true)!!
        assertEquals(CourierLocationBatcher.MAX_POINTS, frame.pointCount)
        assertTrue("oldest dropped", frame.json.contains("\"ts\":10000"))
    }

    @Test
    fun sendsAtTheHubsCadenceAndSequenceRestartsPerSocket() {
        val b = CourierLocationBatcher(LocationCadence(busyMs = 5_000, freeMs = 15_000))
        b.add(fix(0))
        assertEquals(1L, b.frameIfDue(0, busy = true)!!.seq)
        b.add(fix(2_000, lat = 30.6))
        assertNull(b.frameIfDue(4_999, busy = true))
        assertEquals(2L, b.frameIfDue(5_000, busy = true)!!.seq)
        b.add(fix(7_000, lat = 30.7))
        assertNull("free waits longer", b.frameIfDue(10_000, busy = false))
        assertEquals(3L, b.frameIfDue(20_000, busy = false)!!.seq)

        b.resetSequence()
        b.add(fix(21_000, lat = 30.8))
        assertEquals(1L, b.frameIfDue(21_000, busy = false)!!.seq)

        b.updateCadence(LocationCadence(busyMs = 1_000))
        b.add(fix(23_000, lat = 30.9))
        assertEquals(2L, b.frameIfDue(22_000, busy = true)!!.seq)
    }

    @Test
    fun aCourierStandingStillReportsAtTheIdleInterval() {
        val b = CourierLocationBatcher(LocationCadence(busyMs = 5_000, freeMs = 15_000, idleMs = 60_000))
        var t = 0L
        while (t <= CourierLocationBatcher.IDLE_AFTER_MS) {
            b.add(fix(t, lat = 30.5 + (t % 4_000) * 1e-9))
            t += 2_000
        }
        assertTrue(b.isIdle(t))
        assertEquals(60_000L, b.intervalMs(busy = false, nowMs = t))
        assertEquals("busy is never slowed down", 5_000L, b.intervalMs(busy = true, nowMs = t))

        b.add(fix(t + 2_000, lat = 30.51)) // ~1.1 km away
        assertFalse(b.isIdle(t + 2_000))
        assertEquals(15_000L, b.intervalMs(busy = false, nowMs = t + 2_000))
    }
}
