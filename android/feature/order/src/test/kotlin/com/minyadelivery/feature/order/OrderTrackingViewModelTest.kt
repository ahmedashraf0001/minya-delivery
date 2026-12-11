package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.LiveEvent
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.domain.tracking.StreetGraph
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.distanceM
import com.minyadelivery.core.domain.tracking.movedBy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OrderTrackingViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val events = MutableSharedFlow<LiveEvent>()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    /** One street from the shop at 0 m east, past the courier, to the customer at 1500 m, and a side street. */
    private val start = GeoPoint(30.51, 31.34)
    private val shop = start
    private val customer = start.movedBy(1_500.0, 0.0)

    private fun router(): StreetRouter {
        val nodes = listOf(shop, start.movedBy(600.0, 0.0), customer, start.movedBy(600.0, 200.0))
        fun street(a: Int, b: Int) = distanceM(nodes[a], nodes[b]).let { StreetGraph.Street(a, b, it, it, false) }
        return StreetRouter(StreetGraph(nodes, listOf(street(0, 1), street(1, 2), street(1, 3))))
    }

    private fun TestScope.model() = OrderTrackingViewModel(
        orderId = "o",
        orderLive = OrderLive { events },
        courierSpeedKmh = { 18.0 },
        streets = ::router,
        steadyClockMs = { currentTime },
        wallClock = { WALL_START + currentTime },
        routing = dispatcher,
    ).also {
        it.onOrder(order(OrderState.ACCEPTED))
        it.setVisible(true)
        runCurrent()
    }

    private suspend fun TestScope.courierAt(eastM: Double, northM: Double = 0.0) {
        val sample = CourierSample(WALL_START + currentTime, start.movedBy(eastM, northM), 270.0)
        events.emit(LiveEvent.Positions(listOf(sample)))
        runCurrent()
    }

    private fun OrderTrackingViewModel.stop() = setVisible(false)

    @Test
    fun tellsTheMinutesByStreetAndHowFarTheWayIs() = runTest(dispatcher) {
        val model = model()
        assertNull(model.uiState.value.minutesLeft)
        courierAt(600.0)
        val state = model.uiState.value
        assertTrue(state.courierSeen)
        assertEquals(shop, state.trip!!.stop)
        assertEquals(2, state.minutesLeft) // 600 m at 300 m a minute
        assertEquals(0.05f, state.progress, 0.001f)
        model.stop()
    }

    @Test
    fun goesOnToTheCustomerAfterThePurchase() = runTest(dispatcher) {
        val model = model()
        courierAt(0.0)
        model.onOrder(order(OrderState.PURCHASED, version = 2))
        runCurrent()
        assertEquals(customer, model.uiState.value.trip!!.stop)
        assertEquals(5, model.uiState.value.minutesLeft)
        assertEquals(0.5f, model.uiState.value.progress, 0.001f)
        model.stop()
    }

    @Test
    fun plansAgainOnlyWhenTheCourierLeavesTheWay() = runTest(dispatcher) {
        val model = model()
        courierAt(600.0)
        val first = model.uiState.value.trip
        advanceTimeBy(3_000)
        courierAt(590.0, northM = 40.0)
        advanceTimeBy(6_000)
        assertEquals(first, model.uiState.value.trip)
        courierAt(600.0, northM = 150.0)
        advanceTimeBy(10_000)
        assertNotNull(model.uiState.value.trip)
        assertNotSame(first, model.uiState.value.trip)
        assertEquals(shop, model.uiState.value.trip!!.stop)
        model.stop()
    }

    @Test
    fun aLostCourierHasNoMinutes() = runTest(dispatcher) {
        val model = model()
        courierAt(600.0)
        advanceTimeBy(5 * 60_000L)
        events.emit(LiveEvent.CourierLost)
        runCurrent()
        assertEquals(5, model.uiState.value.lostForMinutes)
        assertNull(model.uiState.value.minutesLeft)
        courierAt(600.0)
        assertNull(model.uiState.value.lostForMinutes)
        assertEquals(2, model.uiState.value.minutesLeft)
        model.stop()
    }

    @Test
    fun farFromEveryStreetThereIsNoWayAndNoTime() = runTest(dispatcher) {
        val model = model()
        courierAt(600.0, northM = 5_000.0)
        assertTrue(model.uiState.value.courierSeen)
        assertNull(model.uiState.value.trip)
        assertNull(model.uiState.value.minutesLeft)
        model.stop()
    }

    @Test
    fun listensOnlyWhileVisibleAndWhileACourierIsOnTheWay() = runTest(dispatcher) {
        val model = model()
        assertEquals(1, events.subscriptionCount.value)
        model.setVisible(false)
        runCurrent()
        assertEquals(0, events.subscriptionCount.value)
        model.setVisible(true)
        runCurrent()
        assertEquals(1, events.subscriptionCount.value)
        model.onOrder(order(OrderState.DELIVERED, version = 3))
        runCurrent()
        assertEquals(0, events.subscriptionCount.value)
    }

    @Test
    fun onlyANewerVersionAsksForTheOrderAgain() = runTest(dispatcher) {
        val model = model()
        var asked = 0
        val listening = launch { model.orderChanges.collect { asked++ } }
        runCurrent()
        events.emit(LiveEvent.OrderChanged(1))
        runCurrent()
        assertEquals(0, asked)
        events.emit(LiveEvent.OrderChanged(2))
        runCurrent()
        assertEquals(1, asked)
        listening.cancel()
        model.stop()
    }

    private fun order(state: OrderState, version: Int = 1) = OrderDetail(
        id = "o",
        cityId = "c",
        state = state,
        version = version,
        addressId = "a",
        zoneName = "وسط البلد",
        addressStreet = "شارع سعد زغلول",
        addressLandmark = null,
        addressPoint = customer,
        requestText = "عيش",
        purchasePlaceText = null,
        purchasePoint = shop,
        budgetPiastres = 5_000,
        deliveryFeePiastres = 2_500,
        quotedPricePiastres = null,
        approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID,
        needsClarification = false,
        question = null,
        answer = null,
        amountDuePiastres = null,
        collectedPiastres = null,
        courierName = "كريم",
        courierPhone = null,
        allowedActions = emptyList(),
        photos = emptyList(),
        createdAt = "2026-12-11T10:00:00Z",
        updatedAt = "2026-12-11T10:00:00Z",
    )

    private companion object {
        const val WALL_START = 1_800_000_000_000L
    }
}
