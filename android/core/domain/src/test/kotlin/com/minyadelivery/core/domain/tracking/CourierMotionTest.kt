package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CourierMotionTest {
    private fun fix(atMs: Long, lat: Double, lng: Double = 31.34, bearing: Int = 0) =
        CourierFix(atMs, GeoPoint(lat, lng), bearing, 5.0, 5)

    @Test
    fun noPositionNoPose() {
        assertNull(CourierMotion().poseAt(1_000))
    }

    @Test
    fun movesOverTheRealGapAndStopsAtTheNewestPoint() {
        val m = CourierMotion(playbackDelayMs = 2_000)
        // Server clock is 10 s behind the phone; both points arrive together.
        m.add(listOf(fix(0, 30.5100), fix(2_000, 30.5102)), receivedAtMs = 12_000)
        // Playback starts at 0 when the phone says 12 000 - 10 000 offset ... and plays 2 s behind.
        val start = m.poseAt(12_000)!!
        assertEquals(30.5100, start.point.lat, 1e-7)
        val half = m.poseAt(13_000)!!
        assertEquals(30.5101, half.point.lat, 1e-7)
        assertTrue(half.moving)
        val end = m.poseAt(20_000)!!
        assertEquals(30.5102, end.point.lat, 1e-7)
        // Long after the last point nothing is guessed ahead.
        val later = m.poseAt(60_000)!!
        assertEquals(30.5102, later.point.lat, 1e-7)
        assertFalse(later.moving)
    }

    @Test
    fun aLongSilenceJumpsInsteadOfGliding() {
        val m = CourierMotion(playbackDelayMs = 0)
        m.add(listOf(fix(0, 30.5100)), receivedAtMs = 0)
        m.add(listOf(fix(60_000, 30.5200)), receivedAtMs = 60_000)
        val pose = m.poseAt(30_000)!!
        assertEquals(30.5200, pose.point.lat, 1e-7)
    }

    @Test
    fun olderPointsAreIgnored() {
        val m = CourierMotion(playbackDelayMs = 0)
        m.add(listOf(fix(5_000, 30.5105)), receivedAtMs = 5_000)
        m.add(listOf(fix(1_000, 30.5101)), receivedAtMs = 6_000)
        assertEquals(5_000L, m.latest!!.atMs)
    }

    @Test
    fun leanStaysWithinSixteenDegrees() {
        val m = CourierMotion(playbackDelayMs = 0)
        val pts = (0..20).map { i ->
            val a = Math.toRadians(i * 18.0)
            fix(i * 1_000L, 30.51 + 0.0002 * Math.cos(a), 31.34 + 0.0002 * Math.sin(a))
        }
        m.add(pts, receivedAtMs = 0)
        var t = 0L
        while (t < 20_000) {
            val p = m.poseAt(t)!!
            assertTrue(p.leanDeg in -16.0..16.0)
            t += 16
        }
    }
}
