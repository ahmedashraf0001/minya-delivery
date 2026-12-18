package com.minyadelivery.core.network

import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.OrderFine
import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** docs/AUTO_DISPATCH.md: fines on orders, the customer's due fines and the courier's collection. */
class FinesClientTest {

    private lateinit var server: MockWebServer
    private lateinit var apiClient: MinyaApiClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        apiClient = MinyaApiClient(
            config = ApiConfig(apiBaseUrl = base, supabaseUrl = base, supabasePublishableKey = "sb_test_key"),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
        )
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun orders() = MinyaOrderClient(apiClient, MinyaHttpClientFactory.create())

    private fun couriers() = MinyaCourierClient(apiClient, uploader = { _, _, _ -> Result.success(Unit) })

    private fun ok(body: String) = server.enqueue(MockResponse.Builder().code(200).body(body).build())

    private fun order(extra: String) = """{
        "id":"o1","city_id":"c1","state":"cancelled","version":7,"address_id":"a1","zone_name":"وسط البلد",
        "address_street":"شارع","request_text":"عيش","budget_piastres":10000,"delivery_fee_piastres":2000,
        "payment_method":"cash","payment_state":"unpaid","needs_clarification":false,"allowed_actions":[],
        "created_at":"2026-12-18T10:00:00Z","updated_at":"2026-12-18T10:05:00Z"$extra
    }"""

    @Test
    fun theOrderCarriesTheFineTheCancelCostAndTheReason() = runTest {
        ok(order(""","cancel_costs_fee":true,"fine":{"amount_piastres":2000,"status":"due"},"reason":"price_refused""""))
        val detail = orders().getOrder("o1").getOrThrow()
        assertTrue(detail.cancelCostsFee)
        assertEquals(OrderFine(2000, FineStatus.DUE), detail.fine)
        assertEquals("price_refused", detail.reason)
    }

    @Test
    fun anOlderServerOrAnUnknownStatusMeansNoFine() = runTest {
        ok(order(""))
        val older = orders().getOrder("o1").getOrThrow()
        assertFalse(older.cancelCostsFee)
        assertNull(older.fine)
        assertNull(older.reason)

        ok(order(""","fine":{"amount_piastres":2000,"status":"waived"}"""))
        assertNull(orders().getOrder("o1").getOrThrow().fine)
    }

    @Test
    fun theCustomersDueFinesAreRead() = runTest {
        ok("""{"due":[{"order_id":"o1","amount_piastres":2000,"created_at":"2026-12-18T10:05:00Z"}]}""")
        val due = orders().myFines().getOrThrow()
        assertEquals(1, due.size)
        assertEquals("o1", due.single().orderId)
        assertEquals(2000L, due.single().amountPiastres)
        assertEquals("/v1/me/fines", server.takeRequest().target)
    }

    @Test
    fun theCourierSeesTheFineOfTheEndedOrderAndRecordsItsCollection() = runTest {
        ok(
            """{"offer":null,"order":{"id":"o1","state":"cancelled","version":7,"zone_name":"البلد","address_street":"شارع",
            "request_text":"عيش","budget_piastres":10000,"delivery_fee_piastres":2000,"payment_method":"cash",
            "payment_state":"unpaid","allowed_actions":[],"fine":{"amount_piastres":2000,"status":"due"}}}""",
        )
        val order = couriers().current().getOrThrow().order!!
        assertEquals(OrderFine(2000, FineStatus.DUE), order.fine)
        server.takeRequest()

        ok("""{"due":[{"order_id":"o2","amount_piastres":1500,"customer_name":"منى","customer_phone":"+201000000011","created_at":"2026-12-18T10:05:00Z"}]}""")
        val owed = couriers().dueFines().getOrThrow().single()
        assertEquals("o2", owed.orderId)
        assertEquals(1500L, owed.amountPiastres)
        assertEquals("/v1/courier/fines", server.takeRequest().target)

        ok("""{"status":"paid"}""")
        assertTrue(couriers().collectFine("o1").isSuccess)
        val post = server.takeRequest()
        assertEquals("POST", post.method)
        assertEquals("/v1/courier/orders/o1/fine", post.target)
    }
}
