package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CourierStepsTest {
    private fun order(state: OrderState, actions: List<CourierAction>, quoted: Long? = null, approved: Long? = null) = CourierOrder(
        id = "o", state = state, version = 1, customerName = null, customerPhone = null, zoneName = "z",
        addressStreet = "s", addressLandmark = null, addressPoint = GeoPoint(1.0, 2.0), requestText = "r",
        purchasePlaceText = null, purchasePoint = GeoPoint(3.0, 4.0), budgetPiastres = 10_000, deliveryFeePiastres = 0,
        quotedPricePiastres = quoted, approvedPricePiastres = approved, paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID, amountDuePiastres = null, collectedPiastres = null, allowedActions = actions,
    )

    @Test
    fun theButtonFollowsTheServersAllowedActions() {
        assertEquals(CourierStep.Go(CourierAction.ARRIVE_AT_SOURCE), stepOf(order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE))))
        assertEquals(CourierStep.EnterPrice, stepOf(order(OrderState.AT_SOURCE, listOf(CourierAction.ENTER_PRICE))))
        assertEquals(
            CourierStep.Purchase,
            stepOf(order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED), quoted = 9_000, approved = 9_000)),
        )
        assertEquals(CourierStep.Go(CourierAction.START_DELIVERY), stepOf(order(OrderState.PURCHASED, listOf(CourierAction.START_DELIVERY))))
        assertEquals(CourierStep.Go(CourierAction.ARRIVE_AT_CUSTOMER), stepOf(order(OrderState.ON_THE_WAY, listOf(CourierAction.ARRIVE_AT_CUSTOMER))))
        assertEquals(CourierStep.Deliver, stepOf(order(OrderState.ARRIVED, listOf(CourierAction.MARK_DELIVERED))))
    }

    @Test
    fun overTheBudgetWaitsForTheCustomerUntilApproved() {
        val waiting = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE), quoted = 12_000)
        assertEquals(CourierStep.WaitForCustomer, stepOf(waiting))
        val approved = waiting.copy(approvedPricePiastres = 12_000, allowedActions = listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED))
        assertEquals(CourierStep.Purchase, stepOf(approved))
    }

    @Test
    fun aPriceWithinTheBudgetAlsoWaitsAndANewPriceNeedsANewYes() {
        val within = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED), quoted = 9_000)
        assertEquals(CourierStep.WaitForCustomer, stepOf(within))
        assertEquals(CourierStep.Purchase, stepOf(within.copy(approvedPricePiastres = 9_000)))
        // The courier entered another price after the yes: the old yes does not cover it.
        assertEquals(CourierStep.WaitForCustomer, stepOf(within.copy(quotedPricePiastres = 9_500, approvedPricePiastres = 9_000)))
    }

    @Test
    fun noKnownActionMeansNoButtonAndTheStateIsNotGuessed() {
        assertEquals(CourierStep.Nothing, stepOf(order(OrderState.ON_THE_WAY, emptyList())))
        // The server, not the state, says what is allowed.
        assertEquals(CourierStep.Nothing, stepOf(order(OrderState.ACCEPTED, listOf(CourierAction.START_DELIVERY)).copy(allowedActions = emptyList())))
    }

    @Test
    fun theWayGoesToTheShopBeforeThePurchaseAndToTheCustomerAfter() {
        assertEquals(GeoPoint(3.0, 4.0), nextStopOf(order(OrderState.AT_SOURCE, emptyList())))
        assertEquals(GeoPoint(1.0, 2.0), nextStopOf(order(OrderState.ON_THE_WAY, emptyList())))
    }

    private val stop = GeoPoint(30.7000, 31.2500)

    @Test
    fun nearTheStopNothingIsAsked() {
        // About 55 m north.
        assertNull(lockedDistance(GeoPoint(30.7005, 31.2500), stop))
    }

    @Test
    fun farFromTheStopTheDistanceIsGivenRoundedTo50() {
        // 0.009 degrees of latitude is about 1000 m.
        val far = lockedDistance(GeoPoint(30.7090, 31.2500), stop)
        assertNotNull(far)
        assertEquals(0, far!! % 50)
        assertEquals(1000.0, far.toDouble(), 60.0)
    }

    @Test
    fun withoutAPositionOrAStopNothingIsAsked() {
        assertNull(lockedDistance(null, stop))
        assertNull(lockedDistance(GeoPoint(30.7090, 31.2500), null))
        assertNull(lockedDistance(null, null))
    }

    @Test
    fun theTrackerFollowsTheFiveStops() {
        assertEquals(TrackerStop.SHOP, trackerStopOf(order(OrderState.ACCEPTED, emptyList())))
        assertEquals(TrackerStop.PRICE, trackerStopOf(order(OrderState.AT_SOURCE, emptyList())))
        val waiting = order(OrderState.PRICE_PENDING, emptyList(), quoted = 9_000)
        assertEquals(TrackerStop.PRICE, trackerStopOf(waiting))
        assertEquals(TrackerStop.PURCHASE, trackerStopOf(waiting.copy(approvedPricePiastres = 9_000)))
        assertEquals(TrackerStop.CUSTOMER, trackerStopOf(order(OrderState.PURCHASED, emptyList())))
        assertEquals(TrackerStop.CUSTOMER, trackerStopOf(order(OrderState.ON_THE_WAY, emptyList())))
        assertEquals(TrackerStop.COLLECT, trackerStopOf(order(OrderState.ARRIVED, emptyList())))
    }

    @Test
    fun theCardHeightFollowsTheStep() {
        assertEquals(0.30f, cardFraction(order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE))), 0f)
        assertEquals(0.70f, cardFraction(order(OrderState.AT_SOURCE, listOf(CourierAction.ENTER_PRICE))), 0f)
        assertEquals(0.50f, cardFraction(order(OrderState.ARRIVED, listOf(CourierAction.MARK_DELIVERED))), 0f)
    }

    @Test
    fun theLockShowsWhatIsLeftBeyondOneHundredMetres() {
        // About 55 m: open. About 650 m: locked, said to the nearest 50.
        assertNull(lockedDistance(GeoPoint(30.7005, 31.2500), stop))
        assertEquals(650, lockedDistance(GeoPoint(30.7058, 31.2500), stop))
    }

    @Test
    fun theWaitingStepsAreAppliedInOrderWhileOffline() {
        val bought = afterAction(order(OrderState.ACCEPTED, emptyList()), CourierAction.ARRIVE_AT_SOURCE)!!
        assertEquals(OrderState.AT_SOURCE, bought.state)
        assertEquals(listOf(CourierAction.ENTER_PRICE), bought.allowedActions)
        assertNull(afterAction(bought, CourierAction.MARK_DELIVERED))
    }

    @Test
    fun theShopSearchMatchesNameOrKindAndNeverMoreThanTheLimit() {
        val bakery = ShopPlace("a", "فرن الأمل", ShopCategory.BAKERY, GeoPoint(1.0, 1.0))
        val pharmacy = ShopPlace("b", "صيدلية الشفاء", ShopCategory.PHARMACY, GeoPoint(1.0, 1.0))
        val words = mapOf(ShopCategory.BAKERY to "فرن", ShopCategory.PHARMACY to "صيدلية")
        assertEquals(listOf("a"), matchingShops(listOf(bakery, pharmacy), "الأمل", null, words).map { it.id })
        assertEquals(listOf("b"), matchingShops(listOf(bakery, pharmacy), "", ShopCategory.PHARMACY, words).map { it.id })
        assertEquals(listOf("b"), matchingShops(listOf(bakery, pharmacy), "صيدلية", null, words).map { it.id })
        val many = List(50) { ShopPlace("s$it", "محل $it", ShopCategory.OTHER, GeoPoint(1.0, 1.0)) }
        assertEquals(MAX_RESULTS, matchingShops(many, "", null, words).size)
    }

    @Test
    fun theShopBoughtFromIsThePickedOneElseTheListedOneNextToTheCourier() {
        val here = GeoPoint(30.5086, 31.348)
        val next = ShopPlace("next", "فرن الأمل", ShopCategory.BAKERY, GeoPoint(30.5087, 31.3481))
        val far = ShopPlace("far", "فرن النور", ShopCategory.BAKERY, GeoPoint(30.52, 31.36))
        assertEquals("far", boughtAtShop(far, here, listOf(next))!!.id)
        assertEquals("next", boughtAtShop(null, here, listOf(far, next))!!.id)
        assertNull(boughtAtShop(null, here, listOf(far)))
        assertNull(boughtAtShop(null, null, listOf(next)))
    }
}
