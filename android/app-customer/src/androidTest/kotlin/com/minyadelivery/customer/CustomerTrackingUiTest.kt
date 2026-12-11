package com.minyadelivery.customer

import androidx.activity.ComponentActivity
import androidx.compose.runtime.remember
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.LiveEvent
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.domain.tracking.TripLine
import com.minyadelivery.core.domain.tracking.bearingDeg
import com.minyadelivery.core.domain.tracking.movedBy
import com.minyadelivery.feature.order.OrderDetailScreen
import com.minyadelivery.feature.order.OrderDetailViewModel
import com.minyadelivery.feature.order.OrderTrackingViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Replays a recorded ride into the order screen: the courier on the way, their signal lost, then at the door.
 * The map draws on every frame and never idles, so the test clock is driven by hand and movement reads it.
 */
@RunWith(AndroidJUnit4::class)
class CustomerTrackingUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val center = GeoPoint(30.5146, 31.3480)
    private val shop = center.movedBy(-400.0, 300.0)
    private val customer = center.movedBy(500.0, -350.0)

    /** Advances the paused clock frame by frame until [condition] holds. */
    private fun advanceUntil(what: String, timeoutMs: Long = 15_000, condition: () -> Boolean) {
        val end = System.currentTimeMillis() + timeoutMs
        while (!condition()) {
            check(System.currentTimeMillis() < end) { "timed out waiting for: $what" }
            composeRule.mainClock.advanceTimeBy(100)
            Thread.sleep(10)
        }
    }

    private fun shows(text: String) =
        composeRule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun rideThroughLostSignalToTheDoor() {
        composeRule.mainClock.autoAdvance = false
        val events = Channel<LiveEvent>(Channel.UNLIMITED)
        val live = OrderLive { events.receiveAsFlow() }
        val first = order(OrderState.ON_THE_WAY, version = 1)
        val api = FakeOrderApi(detailsById = mutableMapOf(first.id to first))
        val town = testTown()
        val path = runBlocking { town.streets().route(shop, customer) }!!.path
        val line = TripLine(path)

        composeRule.setContent {
            MinyaTheme {
                val detail = remember { OrderDetailViewModel(first.id, api) }
                val tracking = remember {
                    OrderTrackingViewModel(first.id, live, { 18.0 }, town::streets, { composeRule.mainClock.currentTime })
                }
                OrderDetailScreen(detail, tracking, town, onBack = {}, onOrderAgain = {})
            }
        }

        // On the way: samples every 2 s along the real streets, with one repeated and one late.
        events.trySend(LiveEvent.Connection(up = true))
        val now = System.currentTimeMillis()
        val samples = (0..5).map { i ->
            val at = line.pointAt(i * 40.0)
            CourierSample(now - (5 - i) * 2_000L, at, bearingDeg(line.pointAt(maxOf(0.0, i * 40.0 - 1)), at))
        }
        events.trySend(LiveEvent.Positions(samples.take(4)))
        events.trySend(LiveEvent.Positions(listOf(samples[3], samples[1])))
        events.trySend(LiveEvent.Positions(samples.drop(4)))
        advanceUntil("minutes on the sheet") { shows("في الطريق ليك") && shows("حوالي") }

        // Lost: no minutes any more, the time since last heard instead.
        events.trySend(LiveEvent.CourierLost)
        advanceUntil("lost signal") { shows("آخر ظهور") || shows("مقطوعة") }
        check(!shows("حوالي")) { "minutes must not show while the signal is lost" }

        // Arrival: the server only hints, the order is read again and shows the amount to pay.
        api.detailsById[first.id] = order(OrderState.ARRIVED, version = 2)
        events.trySend(LiveEvent.Positions(listOf(CourierSample(System.currentTimeMillis(), customer, 90.0))))
        events.trySend(LiveEvent.OrderChanged(version = 2))
        advanceUntil("arrival") { shows("عند الباب") && shows("145") }
    }

    private fun order(state: OrderState, version: Int) = OrderDetail(
        id = "ride-1",
        cityId = "qamh",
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
        budgetPiastres = 15_000,
        deliveryFeePiastres = 2_500,
        quotedPricePiastres = 12_000,
        approvedPricePiastres = 12_000,
        paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID,
        needsClarification = false,
        question = null,
        answer = null,
        amountDuePiastres = 14_500,
        collectedPiastres = null,
        courierName = "كريم",
        courierPhone = "+201000000000",
        allowedActions = emptyList(),
        photos = emptyList(),
        createdAt = "2026-12-11T10:00:00Z",
        updatedAt = "2026-12-11T10:00:00Z",
    )
}
