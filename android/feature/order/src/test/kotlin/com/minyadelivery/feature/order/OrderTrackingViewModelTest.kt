package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.StopKind
import com.minyadelivery.core.domain.tracking.StreetGraph
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.TrackingUpdate
import com.minyadelivery.core.domain.tracking.geoDistM
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.consumeAsFlow
import kotlinx.coroutines.flow.onCompletion
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OrderTrackingViewModelTest {

    private val dispatcher = StandardTestDispatcher()
    private val shop = GeoPoint(30.5100, 31.3400)
    private val home = GeoPoint(30.5100, 31.3500)

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private class FakeApi(var order: OrderDetail) : OrderApi {
        var getOrderCalls = 0
        override suspend fun getService() = Result.success(ServiceInfo("city", "منيا القمح", listOf(PaymentMethod.CASH), 100_000, 20.0))
        override suspend fun getOrder(orderId: String): Result<OrderDetail> {
            getOrderCalls++
            return Result.success(order)
        }
        override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> = error("unused")
        override suspend fun listAddresses(): Result<List<CustomerAddress>> = error("unused")
        override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> = error("unused")
        override suspend fun createUploadSlot(idempotencyKey: String, contentType: String, sizeBytes: Long): Result<UploadSlot> = error("unused")
        override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray, onProgress: (Float) -> Unit): Result<Unit> = error("unused")
        override suspend fun createOrder(idempotencyKey: String, request: CreateOrderRequest): Result<CreatedOrder> = error("unused")
        override suspend fun listOrders(): Result<List<OrderSummary>> = error("unused")
        override suspend fun sendCommand(orderId: String, idempotencyKey: String, action: OrderAction, expectedVersion: Int, payload: Map<String, String>): Result<OrderCommandResult> = error("unused")
    }

    private class FakeTracker : CourierTracker {
        var started = 0
        var active = 0
        var channel = Channel<TrackingUpdate>(Channel.UNLIMITED)
        override fun track(orderId: String): Flow<TrackingUpdate> {
            started++
            channel = Channel(Channel.UNLIMITED)
            return channel.consumeAsFlow().onStart { active++ }.onCompletion { active-- }
        }
        fun send(u: TrackingUpdate) = channel.trySend(u)
    }

    /** One straight street from the shop to the home. */
    private fun router(): StreetRouter {
        val n = 11
        val lng = DoubleArray(n) { 31.340 + it * 0.001 }
        val lat = DoubleArray(n) { 30.5100 }
        return StreetRouter(
            StreetGraph(
                classes = listOf("residential"),
                nodeLng = lng,
                nodeLat = lat,
                edgeFrom = IntArray(n - 1) { it },
                edgeTo = IntArray(n - 1) { it + 1 },
                edgeLengthM = DoubleArray(n - 1) { geoDistM(lng[it], lat[it], lng[it + 1], lat[it + 1]) },
                edgeClass = IntArray(n - 1),
                edgeOneWay = BooleanArray(n - 1),
            ),
        )
    }

    private fun order(state: OrderState, version: Int = 3) = OrderDetail(
        id = "o1", cityId = "city", state = state, version = version, addressId = "a1", zoneName = "وسط",
        addressStreet = "شارع المحطة", addressLandmark = null, addressPoint = home, requestText = "عيش",
        purchasePlaceText = "فرن السلام", purchasePoint = shop, budgetPiastres = 5_000, deliveryFeePiastres = 1_500,
        quotedPricePiastres = null, approvedPricePiastres = null, paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID, needsClarification = false, question = null, answer = null,
        amountDuePiastres = null, collectedPiastres = null, courierName = "محمود", courierPhone = null,
        allowedActions = emptyList(), photos = emptyList(), createdAt = "", updatedAt = "",
    )

    private fun fixAt(lng: Double, atMs: Long) = CourierFix(atMs, GeoPoint(30.5100, lng), 90, 5.0, 5)

    private val created = mutableListOf<OrderDetailViewModel>()

    /** Hides every screen, so the poll loop ends and runTest can finish. */
    private fun hideAll() = created.forEach { it.setVisible(false) }

    /** Always hides the screens at the end, also after a failed check, or runTest never ends. */
    private fun trackingTest(block: suspend TestScope.() -> Unit) = runTest(dispatcher) {
        try {
            block()
        } finally {
            hideAll()
            runCurrent()
        }
    }

    private fun vm(api: FakeApi, tracker: FakeTracker, router: StreetRouter? = router()) = OrderDetailViewModel(
        orderId = "o1",
        orderApi = api,
        pollIntervalMs = 3_600_000,
        courierTracker = tracker,
        streetRouterSource = { router },
        nowMs = { 1_000 },
        computeDispatcher = dispatcher,
    ).also { created += it }

    @Test
    fun liveCourierGetsATripToTheShopWithDistanceAndMinutes() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY).copy(state = OrderState.ACCEPTED))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        assertEquals(1, tracker.active)
        tracker.send(TrackingUpdate.Link(TrackingLink.LIVE))
        // The courier is about 190 m west of the street's end, off any street, and walks out to it first.
        tracker.send(TrackingUpdate.Positions(listOf(fixAt(31.338, 900)), receivedAtMs = 1_000))
        runCurrent()
        val t = vm.uiState.value.tracking
        assertNotNull(t)
        assertEquals(TrackingLink.LIVE, t!!.link)
        assertEquals(1, t.fixes.size)
        assertEquals(StopKind.SHOP, t.trip!!.stop.kind)
        assertNotNull(t.progress)
        assertEquals(geoDistM(GeoPoint(30.51, 31.338), shop), t.progress!!.remainingM, 2.0)
        assertEquals(1, t.progress!!.estimatedMinutes)
    }

    @Test
    fun afterPurchaseTheTripGoesToTheCustomer() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        tracker.send(TrackingUpdate.Positions(listOf(fixAt(31.341, 900)), receivedAtMs = 1_000))
        runCurrent()
        val t = vm.uiState.value.tracking!!
        assertEquals(StopKind.CUSTOMER, t.trip!!.stop.kind)
        val metres = geoDistM(GeoPoint(30.51, 31.341), home)
        assertEquals(metres, t.progress!!.remainingM, 5.0)
        assertEquals(TripMinutes.expected(metres), t.progress!!.estimatedMinutes)
    }

    @Test
    fun noLiveLinkBeforeTheCourierAccepts() = trackingTest {
        val api = FakeApi(order(OrderState.IN_REVIEW))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        assertEquals(0, tracker.started)
        assertNull(vm.uiState.value.tracking)
    }

    @Test
    fun hiddenScreenClosesTheLinkAndShowingItOpensItAgain() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        assertEquals(1, tracker.active)
        vm.setVisible(false)
        runCurrent()
        assertEquals(0, tracker.active)
        vm.setVisible(true)
        runCurrent()
        assertEquals(1, tracker.active)
        assertEquals(2, tracker.started)
    }

    @Test
    fun aNewerOrderEventRefetchesAndAnOlderOneDoesNot() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY, version = 3))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        val before = api.getOrderCalls
        tracker.send(TrackingUpdate.OrderChanged("e1", 3))
        runCurrent()
        assertEquals(before, api.getOrderCalls)
        api.order = order(OrderState.ARRIVED, version = 4)
        tracker.send(TrackingUpdate.OrderChanged("e2", 4))
        runCurrent()
        assertEquals(before + 1, api.getOrderCalls)
        assertEquals(OrderState.ARRIVED, vm.uiState.value.order!!.state)
    }

    @Test
    fun deliveredClosesTheLinkAndDropsTheMap() = trackingTest {
        val api = FakeApi(order(OrderState.ARRIVED, version = 4))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        api.order = order(OrderState.DELIVERED, version = 5)
        tracker.send(TrackingUpdate.OrderChanged("e9", 5))
        runCurrent()
        assertEquals(0, tracker.active)
        assertNull(vm.uiState.value.tracking)
    }

    @Test
    fun lostSignalIsShownUntilPositionsReturn() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        tracker.send(TrackingUpdate.Positions(listOf(fixAt(31.341, 900)), 1_000))
        tracker.send(TrackingUpdate.Lost(2_000))
        runCurrent()
        assertTrue(vm.uiState.value.tracking!!.lost)
        tracker.send(TrackingUpdate.Positions(listOf(fixAt(31.342, 95_000)), 96_000))
        runCurrent()
        assertFalse(vm.uiState.value.tracking!!.lost)
        assertEquals(1, vm.uiState.value.tracking!!.fixes.size) // the old one is past 90 s
    }

    @Test
    fun noLiveLinkFromTheServerIsNotAskedAgainForTheSameOrderVersion() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY, version = 3))
        val tracker = FakeTracker()
        val vm = vm(api, tracker)
        vm.setVisible(true)
        runCurrent()
        tracker.send(TrackingUpdate.Link(TrackingLink.UNAVAILABLE))
        tracker.channel.close()
        runCurrent()
        vm.refreshNow()
        runCurrent()
        assertEquals(1, tracker.started)
        api.order = order(OrderState.ON_THE_WAY, version = 4)
        vm.refreshNow()
        runCurrent()
        assertEquals(2, tracker.started)
    }

    @Test
    fun withoutStreetDataTheCourierStillShowsButNoTrip() = trackingTest {
        val api = FakeApi(order(OrderState.ON_THE_WAY))
        val tracker = FakeTracker()
        val vm = vm(api, tracker, router = null)
        vm.setVisible(true)
        runCurrent()
        tracker.send(TrackingUpdate.Positions(listOf(fixAt(31.341, 900)), 1_000))
        runCurrent()
        val t = vm.uiState.value.tracking!!
        assertTrue(t.hasPosition)
        assertNull(t.trip)
        assertNull(t.progress)
    }

    private object TripMinutes {
        fun expected(metres: Double): Int = kotlin.math.ceil(metres / (20.0 * 1000 / 60)).toInt().coerceAtLeast(1)
    }
}
