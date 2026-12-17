package com.minyadelivery.core.network

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.ShopCategory
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CourierShopsClientTest {

    private lateinit var server: MockWebServer
    private lateinit var client: MinyaCourierClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        val apiClient = MinyaApiClient(
            config = ApiConfig(apiBaseUrl = base, supabaseUrl = base, supabasePublishableKey = "sb_test_key"),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("courier-jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
        )
        client = MinyaCourierClient(apiClient, uploader = { _, _, _ -> Result.success(Unit) })
    }

    @After
    fun tearDown() {
        server.close()
    }

    @Test
    fun anOfferCarriesTheRoughSpotTheShopAndTheCustomersFace() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"offer":{"id":"o1","version":3,"offer_expires_at":"2026-12-16T10:00:45Z","zone_name":"البلد",
                "request_text":"عيش وجبنة","budget_piastres":10000,"delivery_fee_piastres":1500,"payment_method":"cash",
                "allowed_actions":["accept_offer","decline_offer"],"rough_point":{"lat":30.7155,"lng":31.2585},
                "purchase_point":{"type":"Point","coordinates":[31.26,30.716]},
                "customer_first_name":"منى","customer_photo_url":"https://example.test/a.jpg"},"order":null}""",
            ).build(),
        )
        val offer = client.current().getOrThrow().offer!!
        assertEquals(GeoPoint(30.7155, 31.2585), offer.roughPoint)
        assertEquals(GeoPoint(30.716, 31.26), offer.purchasePoint)
        assertEquals("منى", offer.customerFirstName)
        assertEquals("https://example.test/a.jpg", offer.customerPhotoUrl)
    }

    @Test
    fun anOfferWithoutTheNewFieldsStillReads() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"offer":{"id":"o1","version":1,"offer_expires_at":"2026-12-16T10:00:45Z","zone_name":"البلد",
                "request_text":"دوا","budget_piastres":5000,"delivery_fee_piastres":1500,"payment_method":"cash"}}""",
            ).build(),
        )
        val offer = client.current().getOrThrow().offer!!
        assertNull(offer.roughPoint)
        assertNull(offer.customerPhotoUrl)
    }

    @Test
    fun suggestionsComeBestFirstAndSkipKindsTheAppDoesNotKnow() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"order_id":"o1","source":"ai","needs":[{"category":"bakery","label":"فرن"},{"category":"spaceships"}],
                "shops":[
                  {"id":"s2","name":"بقالة النور","category":"grocery","category_label":"بقالة","lat":30.71,"lng":31.25,"distance_m":420,"reason":"جبنة","rank":2},
                  {"id":"s9","name":"؟","category":"spaceships","lat":30.71,"lng":31.25,"rank":3},
                  {"id":"s1","name":"فرن الأمل","category":"bakery","lat":30.72,"lng":31.26,"distance_m":150,"reason":"عيش","rank":1}
                ]}""",
            ).build(),
        )
        val got = client.suggestShops("o1").getOrThrow()
        assertEquals("/v1/courier/orders/o1/shops", server.takeRequest().target)
        assertTrue(got.byModel)
        assertEquals(listOf(ShopCategory.BAKERY), got.needs)
        assertEquals(listOf("s1", "s2"), got.shops.map { it.shop.id })
        assertEquals(150, got.shops.first().distanceM)
    }

    @Test
    fun addingAShopSendsTheTrimmedNameTheKindAndWhereTheCourierStands() = runTest {
        server.enqueue(MockResponse.Builder().code(201).body("""{"id":"s7","created":true}""").build())
        val id = client.addShop("  صيدلية الشفاء ", ShopCategory.PHARMACY, GeoPoint(30.7151, 31.2589)).getOrThrow()
        assertEquals("s7", id)
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/v1/courier/shops", request.target)
        val body = networkJson.parseToJsonElement(request.body!!.utf8()).jsonObject
        assertEquals("صيدلية الشفاء", body.getValue("name").jsonPrimitive.content)
        assertEquals("pharmacy", body.getValue("category").jsonPrimitive.content)
        assertEquals(30.7151, body.getValue("lat").jsonPrimitive.double, 0.0)
    }

    @Test
    fun whereTheCourierBoughtSendsTheListedShopOrANewNameWithThePosition() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"id":"s7","name":"فرن الأمل","created":false}""").build())
        assertEquals("فرن الأمل", client.recordPurchaseShop("o1", "s7", null, GeoPoint(30.7, 31.25)).getOrThrow())
        val listed = server.takeRequest()
        assertEquals("/v1/courier/orders/o1/shop", listed.target)
        val first = networkJson.parseToJsonElement(listed.body!!.utf8()).jsonObject
        assertEquals("s7", first.getValue("shop_id").jsonPrimitive.content)
        assertTrue("name" !in first)

        server.enqueue(MockResponse.Builder().code(201).body("""{"id":"s9","name":"فرن الحاج سيد","created":true}""").build())
        client.recordPurchaseShop("o1", null, " فرن الحاج سيد ", GeoPoint(30.7, 31.25)).getOrThrow()
        val second = networkJson.parseToJsonElement(server.takeRequest().body!!.utf8()).jsonObject
        assertEquals("فرن الحاج سيد", second.getValue("name").jsonPrimitive.content)
        assertEquals(31.25, second.getValue("lng").jsonPrimitive.double, 0.0)
        assertTrue("shop_id" !in second)
    }
}
