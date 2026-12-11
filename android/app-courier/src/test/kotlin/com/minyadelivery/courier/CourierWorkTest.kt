package com.minyadelivery.courier

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierApi
import com.minyadelivery.core.domain.courier.CourierCommandPayload
import com.minyadelivery.core.domain.courier.CourierCommandResult
import com.minyadelivery.core.domain.courier.CourierCurrent
import com.minyadelivery.core.domain.courier.CourierLink
import com.minyadelivery.core.domain.courier.CourierLinkEvent
import com.minyadelivery.core.domain.courier.CourierOffer
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.CourierShift
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.TrackingLink
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CourierWorkTest {

    private val shift = CourierShift("s1", "c1", "2026-12-12T08:00:00Z")

    private fun order(state: OrderState, version: Int, vararg actions: CourierAction, amountDue: Long? = null) = CourierOrder(
        id = "o1", cityId = "c1", state = state, version = version,
        customerName = "منى", customerPhone = "+201001234567",
        zoneName = "وسط", addressStreet = "شارع", addressLandmark = null, addressPoint = GeoPoint(30.52, 31.34),
        requestText = "عيش", purchasePlaceText = null, purchasePoint = GeoPoint(30.525, 31.345),
        budgetPiastres = 5_000, deliveryFeePiastres = 1_500, quotedPricePiastres = null, approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID,
        amountDuePiastres = amountDue, collectedPiastres = null, allowedActions = actions.toList(),
    )

    private val offer = CourierOffer(
        orderId = "o1", version = 4, expiresAtMs = null, zoneName = "وسط", addressStreet = "شارع",
        requestText = "عيش", purchasePlaceText = null, purchasePoint = null, tripDistanceM = 800,
        budgetPiastres = 5_000, deliveryFeePiastres = 1_500, paymentMethod = PaymentMethod.CASH,
        allowedActions = listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER),
    )

    private var keyCounter = 0
    private var now = 1_000_000L

    private fun TestScope.newWork(api: FakeCourierApi, link: FakeCourierLink) = CourierWork(
        api = api,
        link = link,
        scope = backgroundScope,
        nowMs = { now },
        newKey = { "key-${++keyCounter}" },
    )

    @Test
    fun startingAShiftOpensTheLinkAndEndingItClosesIt() = runTest {
        val api = FakeCourierApi()
        val link = FakeCourierLink()
        val work = newWork(api, link)
        work.refresh()
        runCurrent()
        assertEquals(CourierPhase.OFF_SHIFT, work.state.value.phase)
        assertEquals(0, link.collectors)

        api.current = CourierCurrent(null, null, shift)
        work.startShift()
        runCurrent()
        assertEquals(1, api.startCalls)
        assertEquals(CourierPhase.ON_SHIFT, work.state.value.phase)
        assertEquals(1, link.collectors)
        link.events.trySend(CourierLinkEvent.Link(TrackingLink.LIVE))
        runCurrent()
        assertEquals(TrackingLink.LIVE, work.state.value.link)

        api.current = CourierCurrent(null, null, null)
        work.endShift()
        runCurrent()
        assertEquals(1, api.endCalls)
        assertEquals(CourierPhase.OFF_SHIFT, work.state.value.phase)
        assertNull(work.state.value.link)
    }

    @Test
    fun aShiftCannotEndWithAnOrderInHand() = runTest {
        val api = FakeCourierApi().apply { current = CourierCurrent(null, order(OrderState.ACCEPTED, 5), shift) }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        work.endShift()
        runCurrent()
        assertEquals(0, api.endCalls)
        assertEquals(CourierProblem.EndShiftWithOrder, work.state.value.problem)
    }

    @Test
    fun aRetryAfterALostAnswerReusesTheSameKeyAndAFreshCommandGetsANewOne() = runTest {
        val api = FakeCourierApi().apply {
            current = CourierCurrent(null, order(OrderState.ACCEPTED, 5, CourierAction.ARRIVE_AT_SOURCE), shift)
            commandResults += Result.failure(ApiError.Offline)
        }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        work.stepAction(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertEquals(CourierProblem.Offline, work.state.value.problem)
        work.stepAction(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertEquals(listOf("key-1", "key-1"), api.commands.map { it.key })
        assertNull(work.state.value.problem)

        api.current = CourierCurrent(null, order(OrderState.ACCEPTED, 5, CourierAction.ARRIVE_AT_SOURCE), shift)
        work.stepAction(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertEquals("answered, so a new tap is a new command", "key-2", api.commands.last().key)
    }

    @Test
    fun aPhotoIsUploadedOnceEvenWhenTheCommandHasToBeRetried() = runTest {
        val api = FakeCourierApi().apply {
            current = CourierCurrent(null, order(OrderState.AT_SOURCE, 6, CourierAction.ENTER_PRICE), shift)
            commandResults += Result.failure(ApiError.Timeout)
        }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        val photo = CourierPhoto("local-1", ByteArray(10))
        work.enterPrice(7_000, photo)
        runCurrent()
        work.enterPrice(7_000, photo)
        runCurrent()
        assertEquals(listOf(CourierPhotoKind.PRICE), api.slots)
        assertEquals(1, api.uploads)
        assertEquals(2, api.commands.size)
        assertEquals(api.commands[0].key, api.commands[1].key)
        val payload = api.commands[1].payload
        assertEquals(7_000L, payload.quotedPricePiastres)
        assertEquals("orders/o1/price-1.jpg", payload.priceAttachmentPath)
    }

    @Test
    fun theReceiptGoesWithMarkPurchasedAndAFailedSlotSendsNothing() = runTest {
        val api = FakeCourierApi().apply {
            current = CourierCurrent(null, order(OrderState.PRICE_PENDING, 7, CourierAction.MARK_PURCHASED), shift)
            slotResult = Result.failure(ApiError.ServerInternal())
        }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        work.markPurchased(CourierPhoto("r1", ByteArray(5)))
        runCurrent()
        assertEquals(CourierProblem.PhotoFailed, work.state.value.problem)
        assertTrue(api.commands.isEmpty())

        api.slotResult = null
        work.markPurchased(CourierPhoto("r1", ByteArray(5)))
        runCurrent()
        assertEquals(CourierAction.MARK_PURCHASED, api.commands.single().action)
        assertEquals("orders/o1/receipt-2.jpg", api.commands.single().payload.receiptAttachmentPath)
    }

    @Test
    fun deliveryCollectsExactlyTheServersAmount() = runTest {
        val api = FakeCourierApi().apply {
            current = CourierCurrent(null, order(OrderState.ARRIVED, 11, CourierAction.MARK_DELIVERED, amountDue = 6_500), shift)
        }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        work.markDelivered()
        runCurrent()
        val sent = api.commands.single()
        assertEquals(CourierAction.MARK_DELIVERED, sent.action)
        assertEquals(6_500L, sent.payload.collectedPiastres)
        assertEquals(11, sent.version)
    }

    @Test
    fun aTakenOfferSaysSoAndRefreshes() = runTest {
        val api = FakeCourierApi().apply {
            current = CourierCurrent(offer, null, shift)
            commandResults += Result.failure(ApiError.VersionConflict())
        }
        val work = newWork(api, FakeCourierLink())
        work.refresh()
        runCurrent()
        val before = api.currentCalls
        api.current = CourierCurrent(null, null, shift)
        work.acceptOffer()
        runCurrent()
        assertEquals(CourierProblem.OfferGone, work.state.value.problem)
        assertEquals(4, api.commands.single().version)
        assertTrue(api.currentCalls > before)
        assertNull(work.state.value.offer)
    }

    @Test
    fun positionsGoOutAsLocFramesAndOrderEventsRefetch() = runTest {
        val api = FakeCourierApi().apply { current = CourierCurrent(null, order(OrderState.ON_THE_WAY, 9), shift) }
        val link = FakeCourierLink()
        val work = newWork(api, link)
        work.refresh()
        runCurrent()
        work.onFix(CourierFix(now, GeoPoint(30.5, 31.3), 90, 5.0, 6))
        runCurrent()
        link.open = true
        link.events.trySend(CourierLinkEvent.Link(TrackingLink.LIVE))
        runCurrent()
        assertEquals("sent right away on open", 1, link.sent.size)
        assertTrue(link.sent[0].contains("\"st\":\"busy\""))
        assertTrue(link.sent[0].contains("[0,30500000,31300000,90,50,6]"))

        now += 3_000
        work.onFix(CourierFix(now, GeoPoint(30.501, 31.3), 0, 5.0, 6))
        runCurrent()
        advanceTimeBy(2_000)
        assertEquals("busy waits 5 s", 1, link.sent.size)
        now += 3_000
        advanceTimeBy(3_000)
        assertEquals(2, link.sent.size)
        assertTrue(link.sent[1].contains("\"s\":2"))

        val calls = api.currentCalls
        link.events.trySend(CourierLinkEvent.OrderChanged("o1", 10))
        runCurrent()
        assertEquals(calls + 1, api.currentCalls)
        assertEquals(2, work.state.value.fixes.size)
    }
}
