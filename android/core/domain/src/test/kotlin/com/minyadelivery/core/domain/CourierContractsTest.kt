package com.minyadelivery.core.domain

import org.junit.Assert.assertEquals
import org.junit.Test

class CourierContractsTest {
    private fun fix(atMs: Long) = LocationFix(atMs, GeoPoint(30.5, 31.3), 0.0, 0.0, 5.0)

    @Test
    fun bufferKeepsTheNewestTwentyInTimeOrder() {
        val buffer = PointBuffer(20)
        (1L..25L).forEach { buffer.add(fix(it * 1000)) }
        val kept = buffer.drain()
        assertEquals(20, kept.size)
        assertEquals((6L..25L).map { it * 1000 }, kept.map { it.atMs })
        assertEquals(0, buffer.size)
    }

    @Test
    fun bufferDropsPointsThatAreNotNewer() {
        val buffer = PointBuffer(20)
        buffer.add(fix(5_000))
        buffer.add(fix(5_000))
        buffer.add(fix(4_000))
        buffer.add(fix(6_000))
        assertEquals(listOf(5_000L, 6_000L), buffer.drain().map { it.atMs })
    }

    @Test
    fun restoredPointsMergeWithNewOnesAndStayCapped() {
        val buffer = PointBuffer(3)
        val unsent = listOf(fix(1_000), fix(2_000), fix(3_000))
        buffer.add(fix(4_000))
        buffer.restore(unsent)
        assertEquals(listOf(2_000L, 3_000L, 4_000L), buffer.drain().map { it.atMs })
    }

    @Test
    fun offerCountdownUsesTheServerClock() {
        val expires = 100_000L
        // Phone 10 s behind the server: 10 s fewer left than the phone alone would say.
        assertEquals(35, offerSecondsLeft(expires, phoneNowMs = 55_000, skewMs = 10_000))
        assertEquals(45, offerSecondsLeft(expires, phoneNowMs = 55_000, skewMs = 0))
        // Rounds up, never below zero.
        assertEquals(1, offerSecondsLeft(expires, phoneNowMs = 99_500, skewMs = 0))
        assertEquals(0, offerSecondsLeft(expires, phoneNowMs = 120_000, skewMs = 0))
    }

    @Test
    fun everyPriceWaitsUntilTheCustomerAgreesToThatPrice() {
        val order = courierOrder(OrderState.PRICE_PENDING, quoted = 19_000, approved = null)
        assertEquals(true, order.waitsForPriceApproval)
        assertEquals(false, order.copy(approvedPricePiastres = 19_000).waitsForPriceApproval)
        // Within the budget too (owner rule 2026-12-18), and a new price needs a new yes.
        assertEquals(true, order.copy(quotedPricePiastres = 14_000).waitsForPriceApproval)
        assertEquals(true, order.copy(quotedPricePiastres = 14_000, approvedPricePiastres = 19_000).waitsForPriceApproval)
        assertEquals(false, courierOrder(OrderState.PRICE_PENDING, quoted = null).waitsForPriceApproval)
    }
}

internal fun courierOrder(state: OrderState, quoted: Long? = null, approved: Long? = null, actions: List<CourierAction> = emptyList()) =
    CourierOrder(
        id = "o", state = state, version = 1, customerName = "سلمى", customerPhone = "+201000000011",
        zoneName = "وسط البلد", addressStreet = "شارع", addressLandmark = null, addressPoint = GeoPoint(30.51, 31.35),
        requestText = "عيش", purchasePlaceText = null, purchasePoint = GeoPoint(30.52, 31.34), budgetPiastres = 15_000,
        deliveryFeePiastres = 2_000, quotedPricePiastres = quoted, approvedPricePiastres = approved,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID, amountDuePiastres = null,
        collectedPiastres = null, allowedActions = actions,
    )
