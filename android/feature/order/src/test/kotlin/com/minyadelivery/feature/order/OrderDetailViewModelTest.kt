package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.network.AccessTokenProvider
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaOrderClient
import com.minyadelivery.core.network.TokenResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertNotEquals
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OrderDetailViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var server: MockWebServer
    private lateinit var orderApi: OrderApi

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        server = MockWebServer()
        server.start()
        val config = ApiConfig(
            apiBaseUrl = server.url("/").toString().trimEnd('/'),
            supabaseUrl = server.url("/").toString().trimEnd('/'),
            supabasePublishableKey = "sb_test",
        )
        val http = MinyaHttpClientFactory.create()
        val apiClient = MinyaApiClient(
            config = config,
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("jwt-1")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
            ioDispatcher = testDispatcher,
        )
        orderApi = MinyaOrderClient(
            apiClient = apiClient,
            uploadHttpClient = http,
            ioDispatcher = testDispatcher,
        )
    }

    @After
    fun tearDown() {
        server.close()
        Dispatchers.resetMain()
    }

    private fun orderJson(
        state: String,
        version: Int,
        allowedActions: List<String> = listOf("cancel"),
        needsClarification: Boolean = false,
        question: String? = null,
        extra: String = "",
    ): String {
        val actionsJson = allowedActions.joinToString(",") { "\"$it\"" }
        val qJson = if (question != null) "\"$question\"" else "null"
        return """{
            "id":"o1","city_id":"c1","state":"$state","version":$version,
            "customer_id":"u1","address_id":"a1","zone_id":"z1","zone_name":"وسط البلد",
            "address_street":"شارع سعد زغلول","address_landmark":null,
            "address_point":{"lat":30.512,"lng":31.346},
            "request_text":"فلتر زيت","purchase_place_text":"محل الترعة",
            "purchase_point":null,
            "budget_piastres":12000,"delivery_fee_piastres":2500,
            "quoted_price_piastres":16500,"approved_price_piastres":null,
            "payment_method":"cash","payment_state":"unpaid",
            "needs_clarification":$needsClarification,"question":$qJson,"answer":null,
            "amount_due_piastres":null,"collected_piastres":null,
            "courier_name":"كريم","courier_phone":null,
            "allowed_actions":[$actionsJson],"photos":[],
            "created_at":"2026-12-11T10:00:00Z","updated_at":"2026-12-11T10:05:00Z"$extra
        }"""
    }

    @Test
    fun pollsEvery20sWhileVisibleAndRunningStopsInBackgroundAndResumesOnReturn() = runTest(testDispatcher) {
        server.enqueue(MockResponse.Builder().code(200).body(orderJson("submitted", 1)).build())
        server.enqueue(MockResponse.Builder().code(200).body(orderJson("in_review", 2)).build())
        server.enqueue(MockResponse.Builder().code(200).body(orderJson("approved", 3)).build())
        server.enqueue(MockResponse.Builder().code(200).body(orderJson("delivered", 4, emptyList())).build())

        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.setVisible(true)
        runCurrent()
        assertEquals(OrderState.SUBMITTED, vm.uiState.value.order?.state)
        assertEquals(1, server.requestCount)

        // Advance 20s -> polls and updates to in_review
        advanceTimeBy(20_000L)
        runCurrent()
        assertEquals(OrderState.IN_REVIEW, vm.uiState.value.order?.state)
        assertEquals(2, server.requestCount)

        // App goes to background -> polling MUST stop
        vm.setVisible(false)
        advanceTimeBy(60_000L)
        runCurrent()
        assertEquals(2, server.requestCount)

        // Return to foreground -> immediate refresh + resumes polling
        vm.setVisible(true)
        runCurrent()
        assertEquals(OrderState.APPROVED, vm.uiState.value.order?.state)
        assertEquals(3, server.requestCount)

        // Next 20s tick brings terminal delivered -> polling stops automatically
        advanceTimeBy(20_000L)
        runCurrent()
        assertEquals(OrderState.DELIVERED, vm.uiState.value.order?.state)
        // Delivered: one more request reads the rating; polling stops after it.
        assertEquals(5, server.requestCount)

        advanceTimeBy(60_000L)
        runCurrent()
        assertEquals(5, server.requestCount)
    }

    @Test
    fun versionConflictReloadsAndShowsNewStateWithoutErrorWall() = runTest(testDispatcher) {
        // Initial load: price_pending v4
        server.enqueue(
            MockResponse.Builder().code(200).body(
                orderJson("price_pending", 4, listOf("approve_price", "cancel")),
            ).build(),
        )
        // Command returns 409 version_conflict
        server.enqueue(
            MockResponse.Builder().code(409).body(
                """{"error":{"code":"version_conflict","detail":{"current_version":5,"current_state":"cancelled"}}}""",
            ).build(),
        )
        // Automatic reload returns v5 cancelled
        server.enqueue(
            MockResponse.Builder().code(200).body(
                orderJson("cancelled", 5, emptyList()),
            ).build(),
        )

        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.setVisible(true)
        runCurrent()
        assertEquals(OrderState.PRICE_PENDING, vm.uiState.value.order?.state)

        vm.onApprovePrice()
        advanceUntilIdle()

        assertEquals(OrderState.CANCELLED, vm.uiState.value.order?.state)
        assertEquals(5, vm.uiState.value.order?.version)
        assertNull("Version conflict must never show an error wall", vm.uiState.value.error)
        assertNotNull("Conflict reload should show informational notice", vm.uiState.value.infoNotice)
    }

    private val commandDone = """{"id":"o1","state":"cancelled","version":5,"budget_piastres":12000,""" +
        """"delivery_fee_piastres":2500,"needs_clarification":false,"event_id":"e"}"""

    private fun enqueue(code: Int, body: String) = server.enqueue(MockResponse.Builder().code(code).body(body).build())

    private fun commandKeys(): List<String?> = (1..server.requestCount)
        .map { server.takeRequest() }
        .filter { it.target.endsWith("/commands") }
        .map { it.headers["Idempotency-Key"] }

    @Test
    fun retryAfterLostAnswerKeepsTheKeyAndAnotherCommandGetsItsOwn() = runTest(testDispatcher) {
        val actions = listOf("approve_price", "cancel")
        enqueue(200, orderJson("price_pending", 4, actions))
        enqueue(500, "")
        enqueue(500, "")
        enqueue(200, commandDone)
        enqueue(200, orderJson("cancelled", 5, emptyList()))

        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        vm.onApprovePrice()
        advanceUntilIdle()
        vm.onApprovePrice()
        advanceUntilIdle()
        vm.onConfirmCancel()
        advanceUntilIdle()

        val keys = commandKeys()
        assertEquals(3, keys.size)
        assertEquals(keys[0], keys[1])
        assertNotEquals(keys[1], keys[2])
    }

    @Test
    fun sameAnswerToALaterQuestionGetsANewKey() = runTest(testDispatcher) {
        val actions = listOf("answer_clarification")
        enqueue(200, orderJson("in_review", 2, actions, true, "q1"))
        enqueue(500, "")
        enqueue(200, orderJson("in_review", 4, actions, true, "q2"))
        enqueue(200, commandDone)
        enqueue(200, orderJson("in_review", 5, emptyList()))

        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        vm.onAnswerInputChanged("yes")
        vm.onSubmitClarificationAnswer()
        advanceUntilIdle()
        vm.refreshNow()
        advanceUntilIdle()
        vm.onSubmitClarificationAnswer()
        advanceUntilIdle()

        val keys = commandKeys()
        assertEquals(2, keys.size)
        assertNotEquals(keys[0], keys[1])
    }

    @Test
    fun anOlderAnswerNeverReplacesANewerOrder() = runTest(testDispatcher) {
        enqueue(200, orderJson("purchased", 6, emptyList()))
        enqueue(200, orderJson("price_pending", 5, listOf("approve_price")))
        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        vm.refreshNow()
        advanceUntilIdle()

        assertEquals(6, vm.uiState.value.order?.version)
        assertEquals(OrderState.PURCHASED, vm.uiState.value.order?.state)
    }

    @Test
    fun refusingThePriceAsksFirstThenSendsRejectPrice() = runTest(testDispatcher) {
        val actions = listOf("approve_price", "reject_price", "cancel")
        enqueue(200, orderJson("price_pending", 4, actions, extra = ""","cancel_costs_fee":true"""))
        enqueue(200, commandDone)
        enqueue(200, orderJson("cancelled", 5, emptyList(), extra = ""","fine":{"amount_piastres":2500,"status":"due"}"""))

        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        assertEquals(true, vm.uiState.value.order?.cancelCostsFee)

        vm.onRequestRejectPrice()
        assertEquals(true, vm.uiState.value.showRejectPriceDialog)
        vm.onDismissRejectPrice()
        assertEquals(false, vm.uiState.value.showRejectPriceDialog)
        assertEquals(1, server.requestCount)

        vm.onRequestRejectPrice()
        vm.onConfirmRejectPrice()
        advanceUntilIdle()

        server.takeRequest()
        val command = server.takeRequest()
        assertEquals("/v1/orders/o1/commands", command.target)
        assertEquals(true, command.body?.utf8()?.contains("\"action\":\"reject_price\""))
        assertEquals(false, vm.uiState.value.showRejectPriceDialog)
        assertEquals(OrderState.CANCELLED, vm.uiState.value.order?.state)
        assertEquals(2500L, vm.uiState.value.order?.fine?.amountPiastres)
    }

    @Test
    fun rejectPriceIsNotOfferedWhenTheServerDoesNotAllowIt() = runTest(testDispatcher) {
        enqueue(200, orderJson("price_pending", 4, listOf("approve_price", "cancel")))
        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        vm.onRequestRejectPrice()
        vm.onConfirmRejectPrice()
        advanceUntilIdle()
        assertEquals(false, vm.uiState.value.showRejectPriceDialog)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun anOrderNoCourierTookSaysWhy() = runTest(testDispatcher) {
        enqueue(200, orderJson("unavailable", 3, emptyList(), extra = ""","reason":"no_courier""""))
        val vm = OrderDetailViewModel(orderId = "o1", orderApi = orderApi)
        vm.refreshNow()
        advanceUntilIdle()
        assertEquals(OrderState.UNAVAILABLE, vm.uiState.value.order?.state)
        assertEquals(com.minyadelivery.core.domain.REASON_NO_COURIER, vm.uiState.value.order?.reason)
    }
}
