package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierCommandPayload
import com.minyadelivery.core.domain.courier.CourierLinkEvent
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.LocationCadence
import com.minyadelivery.core.domain.tracking.TrackingLink
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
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

@OptIn(ExperimentalCoroutinesApi::class)
class MinyaCourierClientTest {

    private lateinit var server: MockWebServer
    private lateinit var client: MinyaCourierClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        val config = ApiConfig(apiBaseUrl = base, supabaseUrl = base, supabasePublishableKey = "sb_test_key")
        val http = MinyaHttpClientFactory.create()
        val api = MinyaApiClient(
            config = config,
            httpClient = http,
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("courier-jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
        )
        client = MinyaCourierClient(api, MinyaOrderClient(api, http))
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun ok(body: String) = MockResponse.Builder().code(200).body(body).build()

    @Test
    fun readsOfferOrderAndShift() = runTest {
        server.enqueue(
            ok(
                """{"offer":{"id":"o1","version":4,"offer_expires_at":"2026-12-12T10:00:30Z","zone_name":"وسط البلد",
                "address_street":"شارع الجيش","request_text":"عيش","purchase_place_text":"فرن","purchase_lat":30.525,
                "purchase_lng":31.345,"trip_distance_m":800,"budget_piastres":5000,"delivery_fee_piastres":1500,
                "payment_method":"cash","allowed_actions":["accept_offer","decline_offer","something_new"]},
                "order":null,"shift":{"id":"s1","city_id":"c1","started_at":"2026-12-12T08:00:00Z"}}""",
            ),
        )
        val current = client.current().getOrThrow()
        val offer = current.offer!!
        assertEquals("o1", offer.orderId)
        assertEquals(1_797_069_630_000L, offer.expiresAtMs)
        assertEquals(GeoPoint(30.525, 31.345), offer.purchasePoint)
        assertEquals(800, offer.tripDistanceM)
        assertEquals(listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER), offer.allowedActions)
        assertNull(current.order)
        assertEquals("s1", current.shift!!.id)
        val req = server.takeRequest()
        assertEquals("/v1/courier/current", req.target)
        assertEquals("Bearer courier-jwt", req.headers["Authorization"])
    }

    @Test
    fun readsTheActiveOrderWithPlainCoordinates() = runTest {
        server.enqueue(
            ok(
                """{"offer":null,"order":{"id":"o1","city_id":"c1","state":"arrived","version":11,"customer_name":"منى",
                "customer_phone":"+201001234567","zone_name":"وسط البلد","address_street":"شارع الجيش","address_landmark":" ",
                "address_lat":30.52,"address_lng":31.34,"address_point":{"type":"Point","coordinates":[31.34,30.52]},
                "request_text":"عيش","purchase_place_text":null,"purchase_lat":null,"purchase_lng":null,"budget_piastres":5000,
                "delivery_fee_piastres":1500,"quoted_price_piastres":4500,"approved_price_piastres":null,"payment_method":"cash",
                "payment_state":"unpaid","amount_due_piastres":6000,"collected_piastres":null,"allowed_actions":["mark_delivered"]},
                "shift":{"id":"s1","city_id":"c1","started_at":"2026-12-12T08:00:00Z"}}""",
            ),
        )
        val order = client.current().getOrThrow().order!!
        assertEquals(OrderState.ARRIVED, order.state)
        assertEquals(GeoPoint(30.52, 31.34), order.addressPoint)
        assertNull(order.purchasePoint)
        assertNull("blank landmark dropped", order.addressLandmark)
        assertEquals(6_000L, order.amountDuePiastres)
        assertEquals(PaymentMethod.CASH, order.paymentMethod)
        assertEquals(listOf(CourierAction.MARK_DELIVERED), order.allowedActions)
    }

    @Test
    fun sendsMoneyAsNumbersAndOnlyTheGivenFields() = runTest {
        server.enqueue(ok("""{"id":"o1","state":"price_pending","version":8,"event_id":"e"}"""))
        val result = client.sendCommand(
            orderId = "o1",
            idempotencyKey = "11111111-1111-4111-8111-111111111111",
            action = CourierAction.ENTER_PRICE,
            expectedVersion = 7,
            payload = CourierCommandPayload(quotedPricePiastres = 4_500, priceAttachmentPath = "orders/o1/price-x.jpg"),
        ).getOrThrow()
        assertEquals(OrderState.PRICE_PENDING, result.state)
        val req = server.takeRequest()
        assertEquals("/v1/orders/o1/commands", req.target)
        assertEquals("11111111-1111-4111-8111-111111111111", req.headers["Idempotency-Key"])
        assertEquals(
            """{"action":"enter_price","expected_version":7,"payload":{"quoted_price_piastres":4500,"price_attachment_path":"orders/o1/price-x.jpg"}}""",
            req.body!!.utf8(),
        )

        server.enqueue(ok("""{"id":"o1","state":"arrived","version":11}"""))
        client.sendCommand("o1", "k2", CourierAction.ARRIVE_AT_CUSTOMER, 10).getOrThrow()
        assertEquals("""{"action":"arrive_at_customer","expected_version":10}""", server.takeRequest().body!!.utf8())
    }

    @Test
    fun asksForACourierUploadSlotAndMapsRefusals() = runTest {
        server.enqueue(ok("""{"order_id":"o1","kind":"receipt","path":"orders/o1/receipt-a.jpg","upload_url":"https://x/u","expires_at":"t"}"""))
        val slot = client.createUploadSlot("o1", CourierPhotoKind.RECEIPT, "image/jpeg", 1234).getOrThrow()
        assertEquals("orders/o1/receipt-a.jpg", slot.path)
        val req = server.takeRequest()
        assertEquals("/v1/courier/uploads", req.target)
        assertEquals("""{"order_id":"o1","kind":"receipt","content_type":"image/jpeg","size_bytes":1234}""", req.body!!.utf8())

        server.enqueue(
            MockResponse.Builder().code(403).body("""{"error":{"code":"transition_not_allowed","detail":null}}""").build(),
        )
        assertTrue(client.createUploadSlot("o1", CourierPhotoKind.PRICE, "image/jpeg", 1).exceptionOrNull() is ApiError.TransitionNotAllowed)
    }

    @Test
    fun startsAndEndsTheShift() = runTest {
        server.enqueue(ok("""{"id":"s1","city_id":"c1","courier_id":"u","started_at":"2026-12-12T08:00:00Z","ended_at":null}"""))
        assertEquals("s1", client.startShift().getOrThrow().id)
        assertEquals("/v1/shifts/start", server.takeRequest().target)
        server.enqueue(
            MockResponse.Builder().code(422).body("""{"error":{"code":"guard_failed:active_order","detail":null}}""").build(),
        )
        assertEquals("active_order", (client.endShift().exceptionOrNull() as ApiError.GuardFailed).reason)
    }

    // --- the courier's socket ---

    private class FakeOpener : RealtimeSocketOpener {
        val listeners = mutableListOf<RealtimeSocketListener>()
        val sent = mutableListOf<String>()
        override fun open(cityId: String, ticket: String, listener: RealtimeSocketListener): RealtimeSocket {
            listeners += listener
            return object : RealtimeSocket {
                override fun close() = Unit
                override fun send(text: String): Boolean {
                    sent += text
                    return true
                }
            }
        }
    }

    @Test
    fun parsesCourierHubFrames() {
        assertEquals(
            CourierHubFrame.Config(5_000, 15_000, 60_000, 2_000),
            RealtimeFrames.parseCourierHubFrame("""{"t":"cfg","ivl":{"busy":5000,"free":15000,"idle":60000},"smp":2000}"""),
        )
        assertNull(RealtimeFrames.parseCourierHubFrame("""{"t":"cfg","ivl":{"busy":5,"free":15000,"idle":60000},"smp":2000}"""))
        assertEquals(
            CourierHubFrame.Event("e1", "o1", 3),
            RealtimeFrames.parseCourierHubFrame("""{"t":"evt","id":"e1","o":"o1","v":3,"k":"state"}"""),
        )
        assertNull(RealtimeFrames.parseCourierHubFrame("""{"t":"cour","ts":1,"p":[]}"""))
    }

    @Test
    fun linkSendsOnlyWhileOpenReportsCadenceAndDropsRepeatedEvents() = runTest {
        val opener = FakeOpener()
        val link = MinyaCourierLink(
            tickets = { Result.success(RealtimeTicket("tk", "city")) },
            opener = opener,
            nowMs = { 0 },
            random = { 0.0 },
        )
        assertFalse(link.send("before"))
        val got = mutableListOf<CourierLinkEvent>()
        val job = launch { link.events().toList(got) }
        runCurrent()
        assertFalse("not open yet", link.send("early"))
        val l = opener.listeners.single()
        l.onOpen()
        l.onMessage("""{"t":"cfg","ivl":{"busy":4000,"free":12000,"idle":50000},"smp":1000}""")
        l.onMessage("""{"t":"evt","id":"e1","o":"o1","v":3,"k":"x"}""")
        l.onMessage("""{"t":"evt","id":"e1","o":"o1","v":3,"k":"x"}""")
        runCurrent()
        assertTrue(link.send("""{"t":"loc"}"""))
        assertEquals(listOf("""{"t":"loc"}"""), opener.sent)
        l.onClosed(4001)
        runCurrent()
        job.cancel()
        assertFalse("closed", link.send("after"))
        assertEquals(
            listOf(
                CourierLinkEvent.Link(TrackingLink.CONNECTING),
                CourierLinkEvent.Link(TrackingLink.LIVE),
                CourierLinkEvent.Cadence(LocationCadence(4_000, 12_000, 50_000, 1_000)),
                CourierLinkEvent.OrderChanged("o1", 3),
                CourierLinkEvent.Link(TrackingLink.REPLACED),
            ),
            got,
        )
    }

    @Test
    fun linkStopsWhenThereIsNoOpenShift() = runTest {
        val link = MinyaCourierLink(
            tickets = { Result.failure(ApiError.NotFound()) },
            opener = FakeOpener(),
            random = { 0.0 },
        )
        assertEquals(
            listOf(CourierLinkEvent.Link(TrackingLink.CONNECTING), CourierLinkEvent.Link(TrackingLink.UNAVAILABLE)),
            link.events().toList(),
        )
    }
}
