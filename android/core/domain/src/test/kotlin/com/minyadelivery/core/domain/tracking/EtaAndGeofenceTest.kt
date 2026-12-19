package com.minyadelivery.core.domain.tracking

import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue

class EtaAndGeofenceTest {
    @Test
    fun unknownSpeedUsesTownDefault() {
        val eta = EtaEstimator()
        assertEquals(20.0, eta.kmh, 0.001)
        // 1 km at 20 km/h is 3 minutes.
        assertEquals(3, eta.estimate(1000.0, 0).minutes)
        assertEquals(180_000L, eta.estimate(1000.0, 0).arrivesAtMs)
    }

    @Test
    fun stoppedFixesDoNotChangeSpeed() {
        val eta = EtaEstimator()
        eta.addSpeed(0.0)
        eta.addSpeed(0.4)
        assertEquals(20.0, eta.kmh, 0.001)
    }

    @Test
    fun speedIsSmoothedNotJumped() {
        val eta = EtaEstimator()
        eta.addSpeed(10.0) // 36 km/h, first reading is taken as is
        assertEquals(36.0, eta.kmh, 0.001)
        eta.addSpeed(5.0)
        // moved 20% of the way from 10 to 5 m/s
        assertEquals(9.0 * 3.6, eta.kmh, 0.001)
    }

    @Test
    fun speedIsClamped() {
        val eta = EtaEstimator()
        eta.addSpeed(30.0)
        assertEquals(EtaEstimator.MAX_KMH, eta.kmh, 0.001)
    }

    @Test
    fun atLeastOneMinute() {
        assertEquals(1, EtaEstimator().estimate(5.0, 0).minutes)
    }

    @Test
    fun geofenceNeedsTheFullStay() {
        val g = StopGeofence(radiusM = 100.0, dwellMs = 20_000, maxAccuracyM = 30.0)
        assertFalse(g.update(60.0, 10.0, 0))
        assertFalse(g.update(60.0, 10.0, 19_999))
        assertTrue(g.update(60.0, 10.0, 20_000))
    }

    @Test
    fun geofenceIgnoresImpreciseFixes() {
        val g = StopGeofence(100.0, 20_000, 30.0)
        g.update(50.0, 10.0, 0)
        // A poor fix at 50 s does not count and does not stop a stay that was already long enough.
        assertFalse(g.update(50.0, 80.0, 50_000))
        assertTrue(g.update(50.0, 10.0, 60_000))
    }

    @Test
    fun leavingTheRadiusStartsOver() {
        val g = StopGeofence(100.0, 20_000, 30.0)
        g.update(50.0, 10.0, 0)
        g.update(150.0, 10.0, 10_000)
        assertFalse(g.update(50.0, 10.0, 25_000))
        assertTrue(g.update(50.0, 10.0, 45_000))
        assertFalse(g.update(300.0, 10.0, 46_000))
    }
}
