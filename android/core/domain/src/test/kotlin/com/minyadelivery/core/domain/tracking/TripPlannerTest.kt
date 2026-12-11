package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class TripPlannerTest {
    private val shop = GeoPoint(30.51, 31.34)
    private val home = GeoPoint(30.52, 31.35)

    @Test
    fun shopUntilPurchaseThenTheCustomer() {
        assertEquals(StopKind.SHOP, TripPlanner.nextStop(OrderState.ACCEPTED, shop, home)!!.kind)
        assertEquals(StopKind.SHOP, TripPlanner.nextStop(OrderState.PRICE_PENDING, shop, home)!!.kind)
        assertEquals(StopKind.CUSTOMER, TripPlanner.nextStop(OrderState.PURCHASED, shop, home)!!.kind)
        assertEquals(StopKind.CUSTOMER, TripPlanner.nextStop(OrderState.ARRIVED, shop, home)!!.kind)
    }

    @Test
    fun noStopWhenThePlaceIsUnknownOrTheCourierIsNotShown() {
        assertNull(TripPlanner.nextStop(OrderState.AT_SOURCE, null, home))
        assertNull(TripPlanner.nextStop(OrderState.APPROVED, shop, home))
        assertNull(TripPlanner.nextStop(OrderState.DELIVERED, shop, home))
    }

    @Test
    fun minutesAreRemainingDistanceOverTheCitySpeedRoundedUp() {
        assertEquals(1, TripPlanner.estimateMinutes(10.0, 20.0))
        assertEquals(3, TripPlanner.estimateMinutes(1_000.0, 20.0)) // 3.0 min
        assertEquals(4, TripPlanner.estimateMinutes(1_001.0, 20.0))
    }

    @Test
    fun progressAlongATripAndOffRoute() {
        val line = TripLine(listOf(GeoPoint(30.510, 31.340), GeoPoint(30.510, 31.350)))
        val trip = CourierTrip(TripStop(StopKind.CUSTOMER, GeoPoint(30.510, 31.350)), line, emptyList())
        val half = TripPlanner.progress(trip, GeoPoint(30.510, 31.345), 20.0)
        assertNotNull(half)
        assertEquals(line.lengthM / 2, half!!.remainingM, 1.0)
        assertNull(TripPlanner.progress(trip, GeoPoint(30.512, 31.345), 20.0))
        assertNull(TripPlanner.progress(trip, GeoPoint(30.510, 31.345), null)!!.estimatedMinutes)
    }
}
