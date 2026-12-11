package com.minyadelivery.feature.order

import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.UploadStatus
import com.minyadelivery.core.network.AccessTokenProvider
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaOrderClient
import com.minyadelivery.core.network.TokenResult
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Follows the server's rule: one key is one order, the same body replays it, another body is refused. */
private class KeyedOrderServer : Dispatcher() {
    enum class Fault { LOSE_REQUEST, LOSE_ANSWER, REFUSE, NONE, TOO_MANY }

    val orders = linkedMapOf<String, String>()
    val faults = ArrayDeque<Fault>()
    var lostRequest: Pair<String, String>? = null
    var baseUrl = ""

    fun deliverLate() {
        val (key, body) = checkNotNull(lostRequest)
        orders.putIfAbsent(key, body)
    }

    override fun dispatch(request: RecordedRequest): MockResponse = when {
        request.target == "/v1/service" -> json(
            200,
            """{"city_id":"c1","city_name":"t","payment_methods":["cash"],"max_budget_piastres":50000,"courier_speed_kmh":18}""",
        )
        request.target == "/v1/addresses" -> json(
            200,
            """{"addresses":[{"id":"a1","street":"s","landmark":null,"point":{"lat":30.5,"lng":31.3},"zone_name":"z","delivery_fee_piastres":2500}]}""",
        )
        request.target == "/v1/uploads" -> {
            val key = Regex("\"idempotency_key\":\"([^\"]+)\"").find(request.body!!.utf8())!!.groupValues[1]
            if (key in orders) {
                json(409, """{"error":{"code":"order_already_exists","detail":null}}""")
            } else {
                json(200, """{"order_id":"o","path":"orders/$key/p.jpg","upload_url":"$baseUrl/put","expires_at":"x"}""")
            }
        }
        request.target == "/put" -> json(200, "")
        else -> createOrder(request.headers["Idempotency-Key"]!!, request.body!!.utf8())
    }

    private fun createOrder(key: String, body: String): MockResponse {
        val lost = MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build()
        val fault = faults.removeFirstOrNull()
        if (fault == Fault.LOSE_REQUEST) return lost.also { lostRequest = key to body }
        if (fault == Fault.REFUSE) return json(422, """{"error":{"code":"guard_failed:outside_zone","detail":null}}""")
        if (fault == Fault.TOO_MANY) return json(429, """{"error":{"code":"rate_limited","detail":null}}""")
        val stored = orders.getOrPut(key) { body }
        if (fault == Fault.LOSE_ANSWER) return lost
        if (stored != body) return json(409, """{"error":{"code":"idempotency_mismatch","detail":null}}""")
        return json(
            201,
            """{"id":"order-of-$key","state":"submitted","version":1,"zone_id":"z","budget_piastres":12000,"delivery_fee_piastres":2500,"payment_method":"cash","payment_state":"unpaid","event_id":"e"}""",
        )
    }

    private fun json(code: Int, body: String) = MockResponse.Builder().code(code).body(body).build()
}

@OptIn(ExperimentalCoroutinesApi::class)
class LostAnswerTest {

    private val dispatcher = StandardTestDispatcher()
    private val backend = KeyedOrderServer()
    private val server = MockWebServer()
    private val dir = Files.createTempDirectory("lost_answer").toFile()
    private val store = FileOrderDraftStore(dir)

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        server.dispatcher = backend
        server.start()
        backend.baseUrl = server.url("/").toString().trimEnd('/')
    }

    @After
    fun tearDown() {
        server.close()
        dir.deleteRecursively()
        Dispatchers.resetMain()
    }

    private fun viewModel(store: OrderDraftStore = this.store): OrderRequestViewModel {
        val http = MinyaHttpClientFactory.create(retryOnConnectionFailure = false)
        val api = MinyaApiClient(
            config = ApiConfig(backend.baseUrl, backend.baseUrl, "sb_test"),
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
            ioDispatcher = dispatcher,
        )
        return OrderRequestViewModel(MinyaOrderClient(api, http, ioDispatcher = dispatcher), store, ioDispatcher = dispatcher)
    }

    private fun TestScope.filledIn(): OrderRequestViewModel = viewModel().also {
        advanceUntilIdle()
        it.onRequestTextChanged("first")
        it.onBudgetTextChanged("120")
    }

    private fun TestScope.send(vm: OrderRequestViewModel) {
        vm.onSubmitOrder()
        advanceUntilIdle()
    }

    @Test
    fun editAfterLostAnswerOpensTheOrderThatArrivedAndKeepsTheEdit() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_ANSWER
        val vm = filledIn()
        val key = vm.uiState.value.draft.idempotencyKey
        send(vm)
        vm.onRequestTextChanged("second")
        send(vm)

        assertEquals("order-of-$key", vm.uiState.value.sentOrderId)
        assertTrue(vm.uiState.value.editKeptAsNewDraft)
        assertEquals(1, backend.orders.size)
        val kept = store.load()!!
        assertEquals("second", kept.requestText)
        assertNotEquals(key, kept.idempotencyKey)
        assertTrue(kept.sentRequests.isEmpty())
    }

    @Test
    fun editAfterLostRequestBecomesTheOnlyOrder() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_REQUEST
        val vm = filledIn()
        send(vm)
        vm.onRequestTextChanged("second")
        send(vm)

        assertFalse(vm.uiState.value.editKeptAsNewDraft)
        assertTrue(backend.orders.values.single().contains("second"))
        assertNull(store.load())

        // The first request turns up after all: it cannot become a second order.
        backend.deliverLate()
        assertEquals(1, backend.orders.size)
    }

    @Test
    fun firstRequestLandingLateBeforeTheEditWins() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_REQUEST
        val vm = filledIn()
        send(vm)
        vm.onRequestTextChanged("second")
        backend.deliverLate()
        send(vm)

        assertTrue(vm.uiState.value.editKeptAsNewDraft)
        assertTrue(backend.orders.values.single().contains("first"))
        assertEquals("second", store.load()!!.requestText)
    }

    @Test
    fun appKilledAfterSendingStillFindsTheOrderAfterAnEdit() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_ANSWER
        send(filledIn())

        val reopened = viewModel(FileOrderDraftStore(dir))
        advanceUntilIdle()
        reopened.onRequestTextChanged("second")
        send(reopened)

        assertTrue(reopened.uiState.value.editKeptAsNewDraft)
        assertEquals(1, backend.orders.size)
    }

    @Test
    fun severalLostEditsStillFindTheOneThatArrived() = runTest(dispatcher) {
        backend.faults += listOf(KeyedOrderServer.Fault.LOSE_ANSWER, KeyedOrderServer.Fault.LOSE_REQUEST)
        val vm = filledIn()
        send(vm)
        vm.onRequestTextChanged("second")
        send(vm)
        vm.onRequestTextChanged("third")
        send(vm)

        assertTrue(vm.uiState.value.editKeptAsNewDraft)
        assertTrue(backend.orders.values.single().contains("first"))
        assertEquals("third", store.load()!!.requestText)
    }

    @Test
    fun photoAddedAfterLostAnswerOpensTheOrderAndStaysInTheNewDraft() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_ANSWER
        val vm = filledIn()
        send(vm)
        val photo = File(dir, "p.jpg").apply { writeBytes(byteArrayOf(1)) }
        vm.onPhotoTaken { Result.success(DraftAttachment("p", photo.path, 1L)) }
        runCurrent()
        send(vm)

        assertTrue(vm.uiState.value.editKeptAsNewDraft)
        assertTrue(photo.exists())
        val kept = store.load()!!.attachments.single()
        assertEquals(UploadStatus.PENDING, kept.status)
        assertNull(kept.remotePath)
    }

    @Test
    fun refusedOrderIsNotRememberedAsSent() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.REFUSE
        val vm = filledIn()
        send(vm)

        assertTrue(vm.uiState.value.submitError is ApiError.GuardFailed)
        assertTrue(store.load()!!.sentRequests.isEmpty())
    }

    @Test
    fun aDraftReplacedElsewhereIsNotBroughtBack() = runTest(dispatcher) {
        val vm = filledIn()
        store.clearAll()
        vm.onRequestTextChanged("left over")

        assertNull(store.load())
    }

    @Test
    fun photoOverTheLimitLeavesNoFile() = runTest(dispatcher) {
        val vm = filledIn()
        val files = (1..4).map { File(dir, "p$it.jpg").apply { writeBytes(byteArrayOf(1)) } }
        files.forEachIndexed { i, f ->
            vm.onPhotoTaken { Result.success(DraftAttachment("p$i", f.path, 1L)) }
            runCurrent()
        }

        assertEquals(3, vm.uiState.value.draft.attachments.size)
        assertEquals(listOf(true, true, true, false), files.map(File::exists))
    }

    @Test
    fun aFreshDraftHasNoBudgetAndCannotBeSent() = runTest(dispatcher) {
        val vm = viewModel()
        advanceUntilIdle()
        vm.onRequestTextChanged("first")

        assertEquals("", vm.uiState.value.budgetText)
        assertFalse(vm.uiState.value.canSubmit)
        vm.onBudgetStep(+1)
        assertTrue(vm.uiState.value.canSubmit)
    }

    @Test
    fun aReplayStoppedByTheRateLimitSaysSoAndFindsTheOrderLater() = runTest(dispatcher) {
        backend.faults += listOf(
            KeyedOrderServer.Fault.LOSE_ANSWER,
            KeyedOrderServer.Fault.NONE,
            KeyedOrderServer.Fault.TOO_MANY,
        )
        val vm = filledIn()
        val key = vm.uiState.value.draft.idempotencyKey
        send(vm)
        vm.onRequestTextChanged("second")
        send(vm)
        assertTrue(vm.uiState.value.submitError is ApiError.RateLimited)

        send(vm)
        assertEquals("order-of-$key", vm.uiState.value.sentOrderId)
    }

    @Test
    fun anAnswerAfterSignOutLeavesNothingForTheNextUser() = runTest(dispatcher) {
        backend.faults += KeyedOrderServer.Fault.LOSE_ANSWER
        val vm = viewModel(store.forSession()).also {
            advanceUntilIdle()
            it.onRequestTextChanged("first user's request")
            it.onBudgetTextChanged("120")
        }
        send(vm)
        vm.onRequestTextChanged("first user's edit")
        store.clearAll()
        send(vm)

        assertTrue(vm.uiState.value.editKeptAsNewDraft)
        assertNull(store.load())
        assertNull(store.loadSelectedAddressId())
    }

    @Test
    fun aDraftStartedWhileSendingSurvivesTheAnswer() = runTest(dispatcher) {
        val vm = filledIn()
        vm.onSubmitOrder()
        store.save(OrderDraft(idempotencyKey = "newer", requestText = "newer"))
        advanceUntilIdle()

        assertEquals("newer", store.load()?.requestText)
    }
}
