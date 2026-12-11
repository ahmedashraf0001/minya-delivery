package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ServiceAreaCheck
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

class MinyaOrderClientTest {

    private lateinit var server: MockWebServer
    private lateinit var orderClient: MinyaOrderClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val config = ApiConfig(
            apiBaseUrl = server.url("/").toString().trimEnd('/'),
            supabaseUrl = server.url("/").toString().trimEnd('/'),
            supabasePublishableKey = "sb_test_key",
        )
        val http = MinyaHttpClientFactory.create()
        val apiClient = MinyaApiClient(
            config = config,
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("cust-jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
        )
        orderClient = MinyaOrderClient(apiClient = apiClient, uploadHttpClient = http)
    }

    @After
    fun tearDown() {
        server.close()
    }

    @Test
    fun fetchesServiceAndChecksInsideAndOutsideArea() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"city_id":"c1","city_name":"منيا القمح","payment_methods":["cash"],"max_budget_piastres":50000,"courier_speed_kmh":18}""",
            ).build(),
        )
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"inside":true,"zone_name":"وسط البلد","delivery_fee_piastres":2500}""",
            ).build(),
        )
        server.enqueue(
            MockResponse.Builder().code(200).body("""{"inside":false}""").build(),
        )

        val service = orderClient.getService().getOrThrow()
        assertEquals("c1", service.cityId)
        assertEquals("منيا القمح", service.cityName)
        assertEquals(listOf(PaymentMethod.CASH), service.paymentMethods)
        assertEquals(50_000L, service.maxBudgetPiastres)
        assertEquals(18.0, service.courierSpeedKmh, 0.01)

        val inside = orderClient.checkServiceArea("c1", GeoPoint(30.512, 31.346)).getOrThrow()
        assertEquals(ServiceAreaCheck.Inside("وسط البلد", 2500L), inside)
        val checkReq = server.takeRequest()
        assertEquals("/v1/service", checkReq.target)
        val areaReq = server.takeRequest()
        assertEquals("/v1/service/check", areaReq.target)
        assertFalse("Coordinates must never go in URL", areaReq.target.contains("30.512"))
        assertTrue(areaReq.body?.utf8()?.contains("\"lat\":30.512") == true)

        val outside = orderClient.checkServiceArea("c1", GeoPoint(30.60, 31.50)).getOrThrow()
        assertEquals(ServiceAreaCheck.Outside, outside)
    }

    @Test
    fun listsAndCreatesAddressesOmittingBlankLandmark() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"addresses":[
                    {"id":"a1","street":"شارع سعد زغلول","landmark":"قدام مخبز الأمل","point":{"lat":30.512,"lng":31.346},"zone_name":"وسط البلد","delivery_fee_piastres":2500},
                    {"id":"a2","street":"طريق الزقازيق","landmark":null,"point":{"lat":30.59,"lng":31.49},"zone_name":null,"delivery_fee_piastres":null}
                ]}""",
            ).build(),
        )
        server.enqueue(
            MockResponse.Builder().code(201).body(
                """{"id":"a3","city_id":"c1","customer_id":"u1","street":"شارع الرشيدي","landmark":null,"created_at":"2026-12-11T10:00:00Z"}""",
            ).build(),
        )

        val list = orderClient.listAddresses().getOrThrow()
        assertEquals(2, list.size)
        assertTrue(list[0].isInsideServiceArea)
        assertEquals(2500L, list[0].deliveryFeePiastres)
        assertFalse(list[1].isInsideServiceArea)
        assertNull(list[1].zoneName)

        val created = orderClient.createAddress(
            CreateAddressRequest(
                cityId = "c1",
                point = GeoPoint(30.513, 31.345),
                street = "شارع الرشيدي",
                landmark = "   ",
            ),
        ).getOrThrow()
        assertEquals("a3", created.id)
        server.takeRequest() // GET /v1/addresses
        val createReq = server.takeRequest()
        val body = createReq.body?.utf8().orEmpty()
        assertFalse("Blank landmark must be omitted for strict schema", body.contains("landmark"))
    }

    @Test
    fun createsUploadSlotUploadsBytesWithProgressAndCreatesOrderWithIdempotencyKey() = runTest {
        val uploadUrl = server.url("/signed-put/orders/o1/p1.jpg?token=abc").toString()
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"order_id":"o1","path":"orders/o1/p1.jpg","upload_url":"$uploadUrl","expires_at":"2026-12-11T12:00:00Z"}""",
            ).build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("").build())
        server.enqueue(
            MockResponse.Builder().code(201).body(
                """{"id":"o1","state":"submitted","version":1,"zone_id":"z1","budget_piastres":12000,"delivery_fee_piastres":2500,"payment_method":"cash","payment_state":"unpaid","event_id":"e1"}""",
            ).build(),
        )

        val key = "550e8400-e29b-41d4-a716-446655440000"
        val slot = orderClient.createUploadSlot(key, "image/jpeg", 4L).getOrThrow()
        assertEquals("orders/o1/p1.jpg", slot.path)

        val progressValues = mutableListOf<Float>()
        orderClient.uploadPhotoBytes(
            uploadUrl = slot.uploadUrl,
            contentType = "image/jpeg",
            bytes = byteArrayOf(1, 2, 3, 4),
            onProgress = { progressValues.add(it) },
        ).getOrThrow()
        assertTrue(progressValues.last() >= 1f)

        val created = orderClient.createOrder(
            idempotencyKey = key,
            request = CreateOrderRequest(
                cityId = "c1",
                addressId = "a1",
                requestText = "فلتر زيت موتور",
                budgetPiastres = 12_000L,
                paymentMethod = PaymentMethod.CASH,
                purchasePlaceText = "محل الترعة",
                purchasePoint = GeoPoint(30.511, 31.344),
                attachmentPaths = listOf(slot.path),
            ),
        ).getOrThrow()
        assertEquals("o1", created.id)
        assertEquals(OrderState.SUBMITTED, created.state)

        server.takeRequest() // POST /v1/uploads
        val putReq = server.takeRequest()
        assertEquals("PUT", putReq.method)
        assertNull("Signed upload PUT must not leak Bearer token", putReq.headers["Authorization"])

        val orderReq = server.takeRequest()
        assertEquals("/v1/orders", orderReq.target)
        assertEquals(key, orderReq.headers["Idempotency-Key"])
        val orderBody = orderReq.body?.utf8().orEmpty()
        assertTrue(orderBody.contains("\"purchase_lat\":30.511"))
        assertTrue(orderBody.contains("\"purchase_lng\":31.344"))
        assertTrue(orderBody.contains("\"request_attachment_paths\":[\"orders/o1/p1.jpg\"]"))
    }

    @Test
    fun readsOrderDetailWithPointsPhotosAndMapsVersionConflictOnCommand() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{
                    "id":"o1","city_id":"c1","state":"price_pending","version":4,
                    "customer_id":"u1","address_id":"a1","zone_id":"z1","zone_name":"وسط البلد",
                    "address_street":"شارع سعد زغلول","address_landmark":"عمارة 14",
                    "address_point":{"lat":30.512,"lng":31.346},
                    "request_text":"فلتر زيت","purchase_place_text":"محل الترعة",
                    "purchase_point":{"lat":30.510,"lng":31.345},
                    "budget_piastres":12000,"delivery_fee_piastres":2500,
                    "quoted_price_piastres":16500,"approved_price_piastres":null,
                    "payment_method":"cash","payment_state":"unpaid",
                    "needs_clarification":false,"question":null,"answer":null,
                    "amount_due_piastres":null,"collected_piastres":null,
                    "courier_name":"كريم","courier_phone":"+201099999999",
                    "allowed_actions":["approve_price","cancel"],
                    "photos":[{"url":"https://signed.local/1.jpg","expires_at":"2026-12-11T13:00:00Z"}],
                    "created_at":"2026-12-11T10:00:00Z","updated_at":"2026-12-11T10:15:00Z"
                }""",
            ).build(),
        )
        server.enqueue(
            MockResponse.Builder().code(409).body(
                """{"error":{"code":"version_conflict","detail":{"current_version":5,"current_state":"purchased"}}}""",
            ).build(),
        )

        val detail = orderClient.getOrder("o1").getOrThrow()
        assertEquals(OrderState.PRICE_PENDING, detail.state)
        assertEquals(4, detail.version)
        assertEquals(GeoPoint(30.512, 31.346), detail.addressPoint)
        assertEquals(GeoPoint(30.510, 31.345), detail.purchasePoint)
        assertEquals(1, detail.photos.size)
        assertEquals(listOf(OrderAction.APPROVE_PRICE, OrderAction.CANCEL), detail.allowedActions)
        assertEquals(PaymentState.UNPAID, detail.paymentState)

        val conflict = orderClient.sendCommand(
            orderId = "o1",
            idempotencyKey = "660e8400-e29b-41d4-a716-446655440000",
            action = OrderAction.APPROVE_PRICE,
            expectedVersion = 4,
            payload = emptyMap(),
        )
        assertTrue(conflict.exceptionOrNull() is ApiError.VersionConflict)
    }

    private val summary = """{"id":"o1","city_id":"c1","state":"submitted","version":1,"address_id":"a1",""" +
        """"zone_name":"z","address_street":"s","request_text":"r","budget_piastres":12000,""" +
        """"delivery_fee_piastres":2500,"payment_method":"cash","payment_state":"unpaid",""" +
        """"needs_clarification":false,"allowed_actions":["cancel"],"created_at":"x","updated_at":"x"}"""

    private suspend fun listWith(order: String) = run {
        server.enqueue(MockResponse.Builder().code(200).body("[$order]").build())
        orderClient.listOrders()
    }

    @Test
    fun missingOrUnknownRequiredFieldsAreAnErrorNotAGuess() = runTest {
        assertEquals(1, listWith(summary).getOrThrow().size)
        listOf(
            summary.replace(""""budget_piastres":12000,""", ""),
            summary.replace(""""payment_method":"cash",""", ""),
            summary.replace(""""payment_state":"unpaid",""", ""),
            summary.replace(""""payment_method":"cash"""", """"payment_method":"shells""""),
            summary.replace(""""payment_state":"unpaid"""", """"payment_state":"odd""""),
        ).forEach { broken ->
            assertTrue(broken, listWith(broken).exceptionOrNull() is ApiError.ServerInternal)
        }
    }

    @Test
    fun unknownStateStaysInTheListWithoutActions() = runTest {
        val order = listWith(summary.replace("submitted", "being_packed")).getOrThrow().single()
        assertEquals(OrderState.UPDATING, order.state)
        assertTrue(order.allowedActions.isEmpty())
        assertTrue(order.state.isRunning)
    }
}
