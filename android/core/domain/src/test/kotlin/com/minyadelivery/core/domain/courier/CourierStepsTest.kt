package com.minyadelivery.core.domain.courier

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.tracking.StopKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CourierStepsTest {

    private val shop = GeoPoint(30.525, 31.345)
    private val home = GeoPoint(30.52, 31.34)

    private fun order(state: OrderState, vararg actions: CourierAction, amountDue: Long? = null) = CourierOrder(
        id = "o1", cityId = "c1", state = state, version = 7,
        customerName = "منى", customerPhone = "+201000000000",
        zoneName = "وسط البلد", addressStreet = "شارع الجيش", addressLandmark = null, addressPoint = home,
        requestText = "عيش", purchasePlaceText = "فرن", purchasePoint = shop,
        budgetPiastres = 5_000, deliveryFeePiastres = 1_500, quotedPricePiastres = null, approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID,
        amountDuePiastres = amountDue, collectedPiastres = null, allowedActions = actions.toList(),
    )

    @Test
    fun eachStateHasOneStepLedByTheServersActions() {
        val goShop = CourierSteps.of(order(OrderState.ACCEPTED, CourierAction.ARRIVE_AT_SOURCE))
        assertEquals(CourierStepKind.GO_TO_SHOP, goShop.kind)
        assertEquals(CourierAction.ARRIVE_AT_SOURCE, goShop.primary)
        assertEquals(StopKind.SHOP, goShop.target?.kind)

        assertEquals(CourierAction.ENTER_PRICE, CourierSteps.of(order(OrderState.AT_SOURCE, CourierAction.ENTER_PRICE)).primary)

        val toCustomer = CourierSteps.of(order(OrderState.ON_THE_WAY, CourierAction.ARRIVE_AT_CUSTOMER))
        assertEquals(CourierStepKind.GO_TO_CUSTOMER, toCustomer.kind)
        assertEquals(home, toCustomer.target?.point)

        assertEquals(StopKind.CUSTOMER, CourierSteps.of(order(OrderState.PURCHASED, CourierAction.START_DELIVERY)).target?.kind)
    }

    @Test
    fun buyingStaysLockedUntilTheServerAllowsIt() {
        val waiting = CourierSteps.of(order(OrderState.PRICE_PENDING, CourierAction.ENTER_PRICE))
        assertEquals(CourierStepKind.WAIT_FOR_APPROVAL, waiting.kind)
        assertNull(waiting.primary)
        assertTrue(waiting.canReenterPrice)

        val buy = CourierSteps.of(order(OrderState.PRICE_PENDING, CourierAction.MARK_PURCHASED, CourierAction.ENTER_PRICE))
        assertEquals(CourierStepKind.BUY_WITH_RECEIPT, buy.kind)
        assertEquals(CourierAction.MARK_PURCHASED, buy.primary)
    }

    @Test
    fun handOverNeedsTheServersAmount() {
        assertNull(CourierSteps.of(order(OrderState.ARRIVED, CourierAction.MARK_DELIVERED)).primary)
        assertEquals(
            CourierAction.MARK_DELIVERED,
            CourierSteps.of(order(OrderState.ARRIVED, CourierAction.MARK_DELIVERED, amountDue = 6_500)).primary,
        )
    }

    @Test
    fun noButtonWithoutPermissionAndUnknownStatesWait() {
        assertNull(CourierSteps.of(order(OrderState.ACCEPTED)).primary)
        val unknown = CourierSteps.of(order(OrderState.UPDATING, CourierAction.ARRIVE_AT_SOURCE))
        assertEquals(CourierStepKind.WAITING, unknown.kind)
        assertNull(unknown.primary)
        assertFalse(unknown.canReenterPrice)
        assertEquals(-1, CourierSteps.progressIndex(CourierStepKind.WAITING))
        assertEquals(4, CourierSteps.progressIndex(CourierStepKind.HAND_OVER))
    }
}
