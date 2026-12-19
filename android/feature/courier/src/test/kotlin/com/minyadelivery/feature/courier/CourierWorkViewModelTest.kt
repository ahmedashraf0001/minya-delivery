package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierCurrent
import com.minyadelivery.core.domain.CourierLive
import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.DueFine
import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.OrderFine
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.ShopSuggestions
import com.minyadelivery.core.domain.SuggestedShop
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.tracking.StreetGraph
import com.minyadelivery.core.domain.tracking.StreetRouter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CourierWorkViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private class Sent(val action: CourierAction, val key: String, val payload: Map<String, Any>)

    private class FakeApi : CourierApi {
        var offer: CourierOffer? = null
        var order: CourierOrder? = null
        var skew = 0L
        val sent = mutableListOf<Sent>()
        var failNext: ApiError? = null
        var onCommand: (CourierAction) -> Unit = {}
        var suggestCalls = 0
        var suggestResult: Result<ShopSuggestions>? = null
        var faceCalls = 0

        override suspend fun startShift() = Result.success(Unit)
        override suspend fun endShift() = Result.success(Unit)
        override suspend fun current() = Result.success(CourierCurrent(offer, order, skew))
        override suspend fun sendCommand(
            orderId: String,
            idempotencyKey: String,
            action: CourierAction,
            expectedVersion: Int,
            payload: Map<String, Any>,
        ): Result<OrderCommandResult> {
            sent += Sent(action, idempotencyKey, payload)
            failNext?.let { failNext = null; return Result.failure(it) }
            onCommand(action)
            return Result.success(OrderCommandResult(orderId, OrderState.ACCEPTED, expectedVersion + 1, 0, 0, null, null, false, null, null, "e"))
        }
        override suspend fun createUploadSlot(orderId: String, contentType: String, sizeBytes: Long) =
            Result.success(UploadSlot(orderId, "orders/$orderId/r.jpg", "https://u", "x"))
        override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray) = Result.success(Unit)
        override suspend fun suggestShops(orderId: String): Result<ShopSuggestions> {
            suggestCalls++
            return suggestResult ?: super.suggestShops(orderId)
        }
        val learnCalls = mutableListOf<Triple<String, String?, GeoPoint?>>()
        override suspend fun recordPurchaseShop(orderId: String, shopId: String?, name: String?, point: GeoPoint?): Result<String> {
            learnCalls += Triple(orderId, shopId, point)
            return Result.success("x")
        }
        var due: List<DueFine> = emptyList()
        var dueCalls = 0
        override suspend fun dueFines(): Result<List<DueFine>> {
            dueCalls++
            return Result.success(due)
        }
        val fineCalls = mutableListOf<String>()
        var fineResult: Result<Unit> = Result.success(Unit)
        override suspend fun collectFine(orderId: String): Result<Unit> {
            fineCalls += orderId
            return fineResult
        }
        override suspend fun downloadImage(url: String): Result<ByteArray> {
            faceCalls++
            return Result.success(byteArrayOf(1, 2, 3))
        }
    }

    private object Silent : CourierLive {
        override fun connect(busy: () -> Boolean): Flow<CourierLiveEvent> = emptyFlow()
        override fun send(fix: LocationFix) = Unit
    }

    private fun TestScope.viewModel(
        api: FakeApi,
        now: () -> Long = { currentTimeMs() },
        undoMs: Long = 0L,
        session: CourierSession = CourierSession(Silent, backgroundScope),
    ) = CourierWorkViewModel(
        api = api,
        session = session,
        streets = { StreetRouter(StreetGraph(emptyList(), emptyList())) },
        nowMs = now,
        steadyClockMs = { 0L },
        routing = dispatcher,
        undoMs = undoMs,
    )

    private fun TestScope.currentTimeMs() = testScheduler.currentTime

    private fun offer(expiresAt: Long) = CourierOffer(
        "o", 4, expiresAt, "وسط البلد", null, "عيش", null, 15_000, 2_000, PaymentMethod.CASH,
        listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER),
    )

    private fun order(state: OrderState, actions: List<CourierAction>, due: Long? = null) = CourierOrder(
        id = "o", state = state, version = 5, customerName = "سلمى", customerPhone = "+201000000011",
        zoneName = "وسط البلد", addressStreet = "شارع", addressLandmark = null, addressPoint = GeoPoint(30.51, 31.35),
        requestText = "عيش", purchasePlaceText = null, purchasePoint = GeoPoint(30.52, 31.34), budgetPiastres = 15_000,
        deliveryFeePiastres = 2_000, quotedPricePiastres = null, approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID, amountDuePiastres = due,
        collectedPiastres = null, allowedActions = actions,
    )

    @Test
    fun aPressThatDidNotReachTheServerKeepsItsKeyAndShowsQueued() = runTest(dispatcher) {
        val api = FakeApi().apply { offer = offer(expiresAt = 45_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.failNext = ApiError.Offline
        vm.accept()
        runCurrent()
        assertTrue(vm.uiState.value.queued)
        assertEquals(1, api.sent.size)

        // A second press does nothing new; the next round sends the same key again.
        vm.accept()
        api.onCommand = { api.offer = null; api.order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertEquals(2, api.sent.size)
        assertEquals(api.sent[0].key, api.sent[1].key)
        assertFalse(vm.uiState.value.queued)
        assertEquals(OrderState.ACCEPTED, vm.uiState.value.order?.state)
        vm.endShiftForTest()
    }

    @Test
    fun aRefusedPressIsDroppedAndTheNextOneGetsANewKey() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.failNext = ApiError.VersionConflict()
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertEquals(CourierNotice.CHANGED_ON_SERVER, vm.uiState.value.notice)
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertEquals(2, api.sent.size)
        assertTrue(api.sent[0].key != api.sent[1].key)
        vm.endShiftForTest()
    }

    @Test
    fun theOfferCountsDownOnTheServerClockAndCloses() = runTest(dispatcher) {
        // Server 5 s ahead of the phone: an offer ending at server 45 s has 40 s left at phone 0.
        val api = FakeApi().apply { offer = offer(expiresAt = 45_000); skew = 5_000 }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        assertEquals(40, vm.uiState.value.secondsLeft)
        api.offer = null
        advanceTimeBy(40_500)
        runCurrent()
        assertNull(vm.uiState.value.offer)
        vm.endShiftForTest()
    }

    @Test
    fun purchaseNeedsTheReceiptAndSendsItsPath() = runTest(dispatcher) {
        val api = FakeApi().apply {
            order = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED))
        }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.purchase()
        assertEquals(CourierNotice.RECEIPT_REQUIRED, vm.uiState.value.notice)
        assertTrue(api.sent.isEmpty())

        vm.attachReceipt(byteArrayOf(1, 2, 3))
        runCurrent()
        assertEquals("orders/o/r.jpg", vm.uiState.value.receiptPath)
        vm.purchase()
        runCurrent()
        assertEquals(CourierAction.MARK_PURCHASED, api.sent.first().action)
        assertEquals("orders/o/r.jpg", api.sent.first().payload["receipt_attachment_path"])
        // The way to the customer starts in the same breath.
        assertEquals(CourierAction.START_DELIVERY, api.sent[1].action)
        vm.endShiftForTest()
    }

    @Test
    fun priceAndCollectedAmountAreSentAsNumbers() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.AT_SOURCE, listOf(CourierAction.ENTER_PRICE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.enterPrice(14_000)
        runCurrent()
        assertEquals(14_000L, api.sent.last().payload["quoted_price_piastres"])

        api.order = order(OrderState.ARRIVED, listOf(CourierAction.MARK_DELIVERED), due = 16_000)
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        vm.deliver()
        runCurrent()
        assertEquals(16_000L, api.sent.last().payload["collected_piastres"])
        vm.endShiftForTest()
    }

    @Test
    fun theShiftDoesNotEndWithAnOrder() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ON_THE_WAY, listOf(CourierAction.ARRIVE_AT_CUSTOMER)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.endShift()
        assertEquals(CourierNotice.SHIFT_HAS_ORDER, vm.uiState.value.notice)
        assertEquals(ShiftState.ON, vm.uiState.value.shift)
        vm.endShiftForTest()
    }

    @Test
    fun aNoticeGoesAwayByItselfAfterAboutFiveSeconds() = runTest(dispatcher) {
        val api = FakeApi().apply { offer = offer(expiresAt = 2_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.offer = null
        advanceTimeBy(2_300)
        runCurrent()
        assertEquals(CourierNotice.OFFER_EXPIRED, vm.uiState.value.notice)
        advanceTimeBy(CourierWorkViewModel.NOTICE_MS + 100)
        runCurrent()
        assertNull(vm.uiState.value.notice)
        vm.endShiftForTest()
    }

    @Test
    fun aNewOfferClearsTheOldNotice() = runTest(dispatcher) {
        val api = FakeApi().apply { offer = offer(expiresAt = 2_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        advanceTimeBy(1_900)
        // The old offer lapses on the phone's clock; the next one is already waiting on the server.
        api.offer = offer(expiresAt = 40_000).copy(orderId = "p")
        advanceTimeBy(400)
        runCurrent()
        assertEquals("p", vm.uiState.value.offer?.orderId)
        assertNull(vm.uiState.value.notice)
        vm.endShiftForTest()
    }

    @Test
    fun deliveringShowsTheCollectedAmountForAMomentThenItGoes() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ARRIVED, listOf(CourierAction.MARK_DELIVERED), due = 16_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.onCommand = { api.order = null }
        vm.deliver()
        runCurrent()
        assertEquals(16_000L, vm.uiState.value.delivered?.piastres)
        advanceTimeBy(CourierWorkViewModel.DELIVERED_MS + 100)
        runCurrent()
        assertNull(vm.uiState.value.delivered)
        vm.endShiftForTest()
    }

    @Test
    fun theDeliveryNoteNeverStaysOverANewOffer() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ARRIVED, listOf(CourierAction.MARK_DELIVERED), due = 16_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.onCommand = { api.order = null; api.offer = offer(expiresAt = 40_000).copy(orderId = "p") }
        vm.deliver()
        runCurrent()
        assertEquals("p", vm.uiState.value.offer?.orderId)
        assertNull(vm.uiState.value.delivered)
        vm.endShiftForTest()
    }

    @Test
    fun aConfirmedStepIsHeldFiveSecondsAndNotSentIfUndone() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api, undoMs = CourierWorkViewModel.UNDO_MS)
        vm.startShift()
        runCurrent()
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        // Shown as done at once, with the undo bar, but nothing has gone out.
        assertEquals(OrderState.AT_SOURCE, vm.uiState.value.order?.state)
        assertEquals(CourierAction.ARRIVE_AT_SOURCE, vm.uiState.value.undo?.action)
        assertTrue(api.sent.isEmpty())
        advanceTimeBy(2_000)
        vm.undo()
        runCurrent()
        assertEquals(OrderState.ACCEPTED, vm.uiState.value.order?.state)
        assertNull(vm.uiState.value.undo)
        advanceTimeBy(CourierWorkViewModel.UNDO_MS)
        runCurrent()
        assertTrue(api.sent.isEmpty())
        vm.endShiftForTest()
    }

    @Test
    fun aHeldStepIsSentOnceTheHoldIsOver() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api, undoMs = CourierWorkViewModel.UNDO_MS)
        vm.startShift()
        runCurrent()
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        advanceTimeBy(CourierWorkViewModel.UNDO_MS - 1)
        runCurrent()
        assertTrue(api.sent.isEmpty())
        advanceTimeBy(2)
        runCurrent()
        assertEquals(CourierAction.ARRIVE_AT_SOURCE, api.sent.single().action)
        vm.endShiftForTest()
    }

    @Test
    fun stepsGivenOfflineGoOutInOrderWhenTheNetIsBack() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.failNext = ApiError.Offline
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        assertTrue(vm.uiState.value.queued)
        assertTrue(vm.uiState.value.offline)
        // The courier goes on: the card shows the next step although the server has not heard of the first.
        assertEquals(OrderState.AT_SOURCE, vm.uiState.value.order?.state)
        assertEquals(1, vm.uiState.value.pendingSteps)

        api.onCommand = { }
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertEquals(listOf(CourierAction.ARRIVE_AT_SOURCE, CourierAction.ARRIVE_AT_SOURCE), api.sent.map { it.action })
        assertEquals(api.sent[0].key, api.sent[1].key)
        assertEquals(0, vm.uiState.value.pendingSteps)
        vm.endShiftForTest()
    }

    @Test
    fun aStepRefusedAfterBeingQueuedOfflineShowsAnExplanation() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.failNext = ApiError.Offline
        vm.go(CourierAction.ARRIVE_AT_SOURCE)
        runCurrent()
        api.failNext = ApiError.VersionConflict()
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertEquals(listOf(CourierAction.ARRIVE_AT_SOURCE), vm.uiState.value.refusals)
        assertEquals(0, vm.uiState.value.pendingSteps)
        assertEquals(OrderState.ACCEPTED, vm.uiState.value.order?.state)
        vm.dismissRefusal()
        assertTrue(vm.uiState.value.refusals.isEmpty())
        vm.endShiftForTest()
    }

    @Test
    fun theBuyingSwipeAlsoStartsTheWayAndUndoTakesBothBack() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.PRICE_PENDING, listOf(CourierAction.MARK_PURCHASED)).copy(quotedPricePiastres = 9_000, approvedPricePiastres = 9_000) }
        val vm = viewModel(api, undoMs = CourierWorkViewModel.UNDO_MS)
        vm.startShift()
        runCurrent()
        vm.attachGoods(byteArrayOf(1))
        runCurrent()
        vm.noReceipt()
        runCurrent()
        vm.purchase()
        runCurrent()
        assertEquals(OrderState.ON_THE_WAY, vm.uiState.value.order?.state)
        vm.undo()
        runCurrent()
        assertEquals(OrderState.PRICE_PENDING, vm.uiState.value.order?.state)
        advanceTimeBy(CourierWorkViewModel.UNDO_MS)
        runCurrent()
        assertTrue(api.sent.none { it.action == CourierAction.MARK_PURCHASED })
        vm.endShiftForTest()
    }

    @Test
    fun withoutAReceiptTheGoodsPhotoIsSentAndTheOfficeHearsOfIt() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.PRICE_PENDING, listOf(CourierAction.MARK_PURCHASED)).copy(quotedPricePiastres = 9_000, approvedPricePiastres = 9_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.noReceipt()
        vm.attachGoods(byteArrayOf(1))
        runCurrent()
        vm.purchase()
        runCurrent()
        val bought = api.sent.first { it.action == CourierAction.MARK_PURCHASED }
        assertEquals("orders/o/r.jpg", bought.payload["goods_photo_path"])
        assertNull(bought.payload["receipt_attachment_path"])
        vm.endShiftForTest()
    }

    @Test
    fun thePurchaseTeachesTheShopListWithThePickedShopAndThePosition() = runTest(dispatcher) {
        val api = FakeApi().apply {
            order = order(OrderState.PRICE_PENDING, listOf(CourierAction.MARK_PURCHASED)).copy(quotedPricePiastres = 9_000, approvedPricePiastres = 9_000)
        }
        val session = CourierSession(Silent, backgroundScope)
        val vm = viewModel(api, session = session)
        vm.startShift()
        runCurrent()
        val here = GeoPoint(30.52, 31.34)
        session.onFix(LocationFix(0, here, 0.0, 0.0, 10.0))
        vm.setPurchaseShop(ShopPlace("s9", "فرن النور", ShopCategory.BAKERY, GeoPoint(30.53, 31.36)))
        vm.attachReceipt(byteArrayOf(1))
        runCurrent()
        assertTrue(api.learnCalls.isEmpty())
        vm.purchase()
        runCurrent()
        assertEquals(listOf(Triple("o", "s9" as String?, here as GeoPoint?)), api.learnCalls)
        vm.endShiftForTest()
    }

    @Test
    fun anOfflinePriceShowsTheWaitAndACorrectedPriceReplacesIt() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.AT_SOURCE, listOf(CourierAction.ENTER_PRICE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        api.failNext = ApiError.Offline
        vm.enterPrice(8_000)
        runCurrent()
        // The pad is gone: the card already waits for the customer, with the price shown.
        assertEquals(OrderState.PRICE_PENDING, vm.uiState.value.order?.state)
        assertEquals(8_000L, vm.uiState.value.order?.quotedPricePiastres)
        assertEquals(CourierStep.WaitForCustomer, stepOf(vm.uiState.value.order!!))

        vm.enterPrice(9_000)
        assertEquals(1, vm.uiState.value.pendingSteps)
        assertEquals(9_000L, vm.uiState.value.order?.quotedPricePiastres)
        runCurrent()
        assertEquals(9_000L, api.sent.last().payload["quoted_price_piastres"])
        vm.endShiftForTest()
    }

    @Test
    fun problemsAndClosingSendTheirPayloadsWithoutBlocking() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.AT_SOURCE, listOf(CourierAction.ENTER_PRICE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.reportProblem("other", " المحل زحمة ")
        vm.reportProblem("no_answer")
        runCurrent()
        assertEquals(mapOf<String, Any>("kind" to "other", "note" to "المحل زحمة"), api.sent[0].payload)
        assertEquals(mapOf<String, Any>("kind" to "no_answer"), api.sent[1].payload)
        vm.closeUnavailable("shop_closed")
        runCurrent()
        assertEquals(CourierAction.CLOSE_UNAVAILABLE, api.sent.last().action)
        assertEquals("shop_closed", api.sent.last().payload["reason"])
        vm.endShiftForTest()
    }

    @Test
    fun movingTheDropAndChangingTheShopRedrawTheWayAtOnce() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        val shop = ShopPlace("s9", "فرن النور", ShopCategory.BAKERY, GeoPoint(30.53, 31.36))
        val door = GeoPoint(30.54, 31.37)
        // Before the server answers, the map already goes to the new shop and the new door.
        vm.setPurchaseShop(shop)
        vm.moveDrop(door)
        assertEquals(shop.point, vm.uiState.value.order?.purchasePoint)
        assertEquals(door, vm.uiState.value.order?.addressPoint)
        runCurrent()
        assertEquals("s9", api.sent[0].payload["shop_id"])
        assertEquals(door.lat, api.sent[1].payload["lat"])
        assertEquals(door.lng, api.sent[1].payload["lng"])
        vm.endShiftForTest()
    }

    @Test
    fun theWayGoesToThePriceAnswerWithOrWithoutTheCustomerInTheApp() = runTest(dispatcher) {
        val waiting = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE)).copy(quotedPricePiastres = 9_000)
        val api = FakeApi().apply { order = waiting }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        advanceTimeBy(61_000)
        runCurrent()
        assertTrue(vm.uiState.value.priceWaitSeconds!! >= 60)
        // The customer says yes in the app: a banner waits for the courier's «تمام».
        api.order = waiting.copy(approvedPricePiastres = 9_000, allowedActions = listOf(CourierAction.MARK_PURCHASED))
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertEquals(9_000L, vm.uiState.value.answerBanner)
        vm.ackAnswer()
        assertNull(vm.uiState.value.answerBanner)
        vm.endShiftForTest()
    }

    @Test
    fun nearTheShopForLongEnoughRaisesTheCardAndTheLockShowsTheDistance() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val session = CourierSession(Silent, backgroundScope)
        val vm = viewModel(api, session = session)
        vm.startShift()
        runCurrent()
        val shop = api.order!!.purchasePoint!!
        // About 650 m south of the shop.
        session.onFix(LocationFix(0, GeoPoint(shop.lat - 0.0058, shop.lng), 0.0, 5.0, 10.0))
        runCurrent()
        assertEquals(650, vm.uiState.value.lockedBy)
        assertFalse(vm.uiState.value.nearStop)
        assertTrue(vm.uiState.value.eta != null || vm.uiState.value.trip == null)

        session.onFix(LocationFix(1_000, GeoPoint(shop.lat - 0.0003, shop.lng), 0.0, 1.0, 10.0))
        runCurrent()
        assertNull(vm.uiState.value.lockedBy)
        assertFalse(vm.uiState.value.nearStop)
        session.onFix(LocationFix(21_500, GeoPoint(shop.lat - 0.0003, shop.lng), 0.0, 1.0, 10.0))
        runCurrent()
        assertTrue(vm.uiState.value.nearStop)
        vm.endShiftForTest()
    }

    @Test
    fun arrivingFarAwaySendsTheReasonAndThePosition() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.ACCEPTED, listOf(CourierAction.ARRIVE_AT_SOURCE)) }
        val session = CourierSession(Silent, backgroundScope)
        val vm = viewModel(api, session = session)
        vm.startShift()
        runCurrent()
        session.onFix(LocationFix(0, GeoPoint(30.5, 31.3), 0.0, 0.0, 10.0))
        runCurrent()
        vm.arriveAtSource("shop_moved")
        runCurrent()
        assertEquals("shop_moved", api.sent.single().payload["far_reason"])
        assertEquals(30.5, api.sent.single().payload["lat"])
        vm.endShiftForTest()
    }

    @Test
    fun theCustomerNotAnsweringGivesTheOrderUpWithItsReason() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE)).copy(quotedPricePiastres = 9_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.customerDidNotAnswer()
        runCurrent()
        assertEquals(CourierAction.REJECT_PRICE, api.sent.single().action)
        assertEquals("no_answer", api.sent.single().payload["by"])
        vm.endShiftForTest()
    }

    /** Stops the work loop so runTest can finish. */
    private fun CourierWorkViewModel.endShiftForTest() = stopForTest()

    @Test
    fun anOfferBringsItsShopsAndTheCustomersFaceOnce() = runTest(dispatcher) {
        val bakery = ShopPlace("s1", "فرن الأمل", ShopCategory.BAKERY, GeoPoint(30.52, 31.34))
        val api = FakeApi().apply {
            offer = offer(expiresAt = 45_000).copy(customerPhotoUrl = "https://x/a.jpg", customerFirstName = "سلمى")
            suggestResult = Result.success(ShopSuggestions("o", false, listOf(ShopCategory.BAKERY), listOf(SuggestedShop(bakery, 120, "عيش", 1))))
        }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        assertEquals("s1", vm.uiState.value.suggestions?.shops?.single()?.shop?.id)
        assertFalse(vm.uiState.value.suggesting)
        assertEquals(3, vm.uiState.value.faces["o"]?.size)

        // Polling the same offer asks for neither again.
        advanceTimeBy(CourierWorkViewModel.POLL_MS * 3 + 1)
        runCurrent()
        assertEquals(1, api.suggestCalls)
        assertEquals(1, api.faceCalls)
        vm.endShiftForTest()
    }

    @Test
    fun suggestionsRefusedByTheServerAreNotAskedForAgain() = runTest(dispatcher) {
        val api = FakeApi().apply {
            offer = offer(expiresAt = 45_000)
            suggestResult = Result.failure(ApiError.NotFound())
        }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        assertNull(vm.uiState.value.suggestions)
        assertFalse(vm.uiState.value.suggesting)
        advanceTimeBy(CourierWorkViewModel.POLL_MS * 3 + 1)
        runCurrent()
        assertEquals(1, api.suggestCalls)

        // Offline is different: the next round tries again.
        val offline = FakeApi().apply { offer = offer(expiresAt = 45_000); suggestResult = Result.failure(ApiError.Offline) }
        val vm2 = viewModel(offline)
        vm2.startShift()
        runCurrent()
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertTrue(offline.suggestCalls >= 2)
        vm.endShiftForTest()
        vm2.endShiftForTest()
    }

    private fun overBudget() = order(
        OrderState.PRICE_PENDING,
        listOf(CourierAction.ENTER_PRICE, CourierAction.APPROVE_PRICE, CourierAction.REJECT_PRICE),
    ).copy(quotedPricePiastres = 19_000)

    @Test
    fun theCustomersPhoneAnswerIsRecordedByThePhone() = runTest(dispatcher) {
        val api = FakeApi().apply { order = overBudget() }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        assertEquals(CourierStep.WaitForCustomer, stepOf(vm.uiState.value.order!!))

        vm.customerApproved(AnswerChannel.WHATSAPP)
        runCurrent()
        assertEquals(CourierAction.APPROVE_PRICE, api.sent.last().action)
        assertEquals("whatsapp", api.sent.last().payload["by"])
        vm.customerApproved(AnswerChannel.PHONE)
        runCurrent()
        assertEquals("phone", api.sent.last().payload["by"])

        vm.customerRefusedByPhone()
        runCurrent()
        assertEquals(CourierAction.REJECT_PRICE, api.sent.last().action)
        assertEquals("phone", api.sent.last().payload["by"])
        vm.endShiftForTest()
    }

    @Test
    fun aPhoneAnswerTheServerDoesNotAllowIsNotSent() = runTest(dispatcher) {
        val api = FakeApi().apply { order = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE)).copy(quotedPricePiastres = 19_000) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.customerApproved(AnswerChannel.PHONE)
        vm.customerRefusedByPhone()
        runCurrent()
        assertTrue(api.sent.isEmpty())
        vm.endShiftForTest()
    }

    @Test
    fun nothingIsBoughtBeforeTheCustomerAgreesToThePrice() = runTest(dispatcher) {
        val unapproved = order(OrderState.PRICE_PENDING, listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED))
            .copy(quotedPricePiastres = 9_000)
        val api = FakeApi().apply { order = unapproved }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.attachReceipt(byteArrayOf(1))
        runCurrent()
        vm.purchase()
        runCurrent()
        assertTrue(api.sent.isEmpty())
        assertEquals(CourierNotice.PRICE_NOT_APPROVED, vm.uiState.value.notice)

        // The server refuses too when the app thought it was approved.
        api.order = unapproved.copy(approvedPricePiastres = 9_000)
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        vm.attachReceipt(byteArrayOf(1))
        runCurrent()
        api.failNext = ApiError.GuardFailed("price_not_approved")
        vm.purchase()
        runCurrent()
        assertEquals(CourierAction.MARK_PURCHASED, api.sent.single().action)
        assertEquals(CourierNotice.PRICE_NOT_APPROVED, vm.uiState.value.notice)
        vm.endShiftForTest()
    }

    @Test
    fun aDueFineOnTheEndedOrderIsShownNotWorkedAndCollected() = runTest(dispatcher) {
        val ended = order(OrderState.CANCELLED, emptyList()).copy(fine = OrderFine(2_000, FineStatus.DUE))
        val api = FakeApi().apply { order = ended }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        // The ended order is not work any more: no order on screen, the shift is free.
        assertNull(vm.uiState.value.order)
        assertEquals(FineDue("o", 2_000), vm.uiState.value.fineDue)

        vm.collectFine()
        runCurrent()
        assertEquals(listOf("o"), api.fineCalls)
        assertNull(vm.uiState.value.fineDue)

        // The server still lists it a moment later: it does not come back.
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertNull(vm.uiState.value.fineDue)
        vm.endShiftForTest()
    }

    @Test
    fun whenTheOrderEndsAtTheShopItsFineComesFromTheFinesList() = runTest(dispatcher) {
        val api = FakeApi().apply { order = overBudget() }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        assertEquals(1, api.dueCalls)
        assertNull(vm.uiState.value.fineDue)

        // The refusal ends the order; the server no longer lists it as current.
        api.onCommand = { api.order = null; api.due = listOf(DueFine("o", 2_000, "2026-12-18T10:00:00Z")) }
        vm.customerRefusedByPhone()
        runCurrent()
        assertNull(vm.uiState.value.order)
        assertEquals(FineDue("o", 2_000), vm.uiState.value.fineDue)
        assertEquals(2, api.dueCalls)

        // Waiting for the next offer does not read the list again.
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertEquals(2, api.dueCalls)
        vm.endShiftForTest()
    }

    @Test
    fun laterHidesTheFineAndAFailedCollectionKeepsIt() = runTest(dispatcher) {
        val ended = order(OrderState.CANCELLED, emptyList()).copy(fine = OrderFine(2_000, FineStatus.DUE))
        val api = FakeApi().apply { order = ended; fineResult = Result.failure(ApiError.Offline) }
        val vm = viewModel(api)
        vm.startShift()
        runCurrent()
        vm.collectFine()
        runCurrent()
        assertEquals(FineDue("o", 2_000), vm.uiState.value.fineDue)
        assertEquals(CourierNotice.OFFLINE, vm.uiState.value.notice)

        vm.fineLater()
        assertNull(vm.uiState.value.fineDue)
        advanceTimeBy(CourierWorkViewModel.POLL_MS + 1)
        runCurrent()
        assertNull(vm.uiState.value.fineDue)

        // A paid fine is never shown.
        val paid = FakeApi().apply { order = ended.copy(id = "p", fine = OrderFine(2_000, FineStatus.PAID)) }
        val vm2 = viewModel(paid)
        vm2.startShift()
        runCurrent()
        assertNull(vm2.uiState.value.fineDue)
        vm.endShiftForTest()
        vm2.endShiftForTest()
    }
}
