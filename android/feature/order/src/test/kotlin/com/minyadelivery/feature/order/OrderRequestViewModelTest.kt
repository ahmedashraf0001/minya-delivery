package com.minyadelivery.feature.order

import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.PaymentMethod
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
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.SocketEffect
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OrderRequestViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var server: MockWebServer
    private lateinit var tempDir: File
    private lateinit var orderApi: OrderApi
    private lateinit var draftStore: FileOrderDraftStore

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        server = MockWebServer()
        server.start()
        tempDir = Files.createTempDirectory("req_vm_test").toFile()
        draftStore = FileOrderDraftStore(tempDir)
        val config = ApiConfig(
            apiBaseUrl = server.url("/").toString().trimEnd('/'),
            supabaseUrl = server.url("/").toString().trimEnd('/'),
            supabasePublishableKey = "sb_test",
        )
        val http = MinyaHttpClientFactory.create(retryOnConnectionFailure = false)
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
        tempDir.deleteRecursively()
        Dispatchers.resetMain()
    }

    private fun enqueueServiceAndAddresses() {
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"city_id":"c1","city_name":"منيا القمح","payment_methods":["cash"],"max_budget_piastres":50000,"courier_speed_kmh":18}""",
            ).build(),
        )
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"addresses":[{"id":"a1","street":"شارع سعد زغلول","landmark":"عمارة 14","point":{"lat":30.512,"lng":31.346},"zone_name":"وسط البلد","delivery_fee_piastres":2500}]}""",
            ).build(),
        )
    }

    @Test
    fun lostAnswerFollowedByRetrySendsSameIdempotencyKeyAndCreatesOneOrder() = runTest(testDispatcher) {
        enqueueServiceAndAddresses()
        // First POST /v1/orders drops socket before response arrives
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        // Retry returns stored 201 response for same idempotency key
        server.enqueue(
            MockResponse.Builder().code(201).body(
                """{"id":"o-123","state":"submitted","version":1,"zone_id":"z1","budget_piastres":12000,"delivery_fee_piastres":2500,"payment_method":"cash","payment_state":"unpaid","event_id":"e1"}""",
            ).build(),
        )

        val vm = OrderRequestViewModel(orderApi = orderApi, draftStore = draftStore, ioDispatcher = testDispatcher)
        advanceUntilIdle()

        vm.onRequestTextChanged("فلتر زيت موتور")
        vm.onNextStep()
        vm.onSelectAnyNearby(true)
        vm.onNextStep()

        val keyBeforeSend = draftStore.load()?.idempotencyKey
        assertNotNull(keyBeforeSend)

        // First send -> lost answer
        vm.onSubmitOrder()
        advanceUntilIdle()
        assertEquals(ApiError.Offline, vm.uiState.value.submitError)
        assertNull(vm.uiState.value.sentOrderId)
        // Draft MUST still exist with same key!
        assertEquals(keyBeforeSend, draftStore.load()?.idempotencyKey)

        // Retry -> succeeds with same key and clears draft
        vm.onSubmitOrder()
        advanceUntilIdle()
        assertEquals("o-123", vm.uiState.value.sentOrderId)
        assertNull(draftStore.load())

        server.takeRequest() // GET /v1/service
        server.takeRequest() // GET /v1/addresses
        val firstPost = server.takeRequest()
        val retryPost = server.takeRequest()
        assertEquals("/v1/orders", firstPost.target)
        assertEquals("/v1/orders", retryPost.target)
        assertEquals(keyBeforeSend, firstPost.headers["Idempotency-Key"])
        assertEquals(keyBeforeSend, retryPost.headers["Idempotency-Key"])
    }

    @Test
    fun photoUploadFailureIsVisibleAndRetriesOnlyFailedPhoto() = runTest(testDispatcher) {
        enqueueServiceAndAddresses()
        val photo1 = File(tempDir, "p1.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val photo2 = File(tempDir, "p2.jpg").apply { writeBytes(byteArrayOf(4, 5, 6)) }

        val putUrl1 = server.url("/put/p1").toString()
        val putUrl2 = server.url("/put/p2").toString()

        // Photo 1 slot + PUT succeed; Photo 2 slot succeeds + PUT fails with 500
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"order_id":"o2","path":"orders/o2/p1.jpg","upload_url":"$putUrl1","expires_at":"2026-12-11T12:00:00Z"}""",
            ).build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("").build())
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"order_id":"o2","path":"orders/o2/p2.jpg","upload_url":"$putUrl2","expires_at":"2026-12-11T12:00:00Z"}""",
            ).build(),
        )
        server.enqueue(MockResponse.Builder().code(500).body("err").build())

        // Retry photo 2 alone -> slot + PUT succeed
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"order_id":"o2","path":"orders/o2/p2.jpg","upload_url":"$putUrl2","expires_at":"2026-12-11T12:00:00Z"}""",
            ).build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("").build())

        val vm = OrderRequestViewModel(orderApi = orderApi, draftStore = draftStore, ioDispatcher = testDispatcher)
        advanceUntilIdle()

        vm.onRequestTextChanged("طلب بصورتين")
        vm.onPhotoTaken { Result.success(DraftAttachment("id1", photo1.absolutePath, 3L)) }
        runCurrent()
        vm.onPhotoTaken { Result.success(DraftAttachment("id2", photo2.absolutePath, 3L)) }
        runCurrent()
        vm.onNextStep()
        vm.onNextStep()

        vm.onSubmitOrder()
        advanceUntilIdle()

        // Photo 1 uploaded, Photo 2 failed, order NOT sent yet
        val attsAfterFail = vm.uiState.value.draft.attachments
        assertEquals(UploadStatus.UPLOADED, attsAfterFail[0].status)
        assertEquals("orders/o2/p1.jpg", attsAfterFail[0].remotePath)
        assertEquals(UploadStatus.FAILED, attsAfterFail[1].status)
        assertNull(vm.uiState.value.sentOrderId)

        val requestsBeforeRetry = server.requestCount
        // Retry ONLY failed photo 2
        vm.onRetryAttachment("id2")
        advanceUntilIdle()

        val attsAfterRetry = vm.uiState.value.draft.attachments
        assertEquals(UploadStatus.UPLOADED, attsAfterRetry[0].status)
        assertEquals(UploadStatus.UPLOADED, attsAfterRetry[1].status)
        assertEquals("orders/o2/p2.jpg", attsAfterRetry[1].remotePath)
        // Exactly 2 requests added (POST /v1/uploads + PUT for photo 2 only; photo 1 NOT re-uploaded!)
        assertEquals(requestsBeforeRetry + 2, server.requestCount)
    }

    @Test
    fun theCustomerIsNeverAskedForAnAmountAndTheOwnLimitGoesToTheServer() = runTest(testDispatcher) {
        enqueueServiceAndAddresses()
        val vm = OrderRequestViewModel(orderApi = orderApi, draftStore = draftStore, ioDispatcher = testDispatcher)
        advanceUntilIdle()

        // 500 EGP is the limit the service answers with.
        assertEquals(50_000L, vm.uiState.value.draft.budgetPiastres)
        vm.onRequestTextChanged("عيش")
        assertTrue(vm.uiState.value.canSubmit)
    }

    @Test
    fun aSendRefusedOverAnUnpaidFineLoadsTheAmount() = runTest(testDispatcher) {
        enqueueServiceAndAddresses()
        server.enqueue(MockResponse.Builder().code(422).body("""{"error":{"code":"guard_failed:fine_unpaid"}}""").build())
        server.enqueue(
            MockResponse.Builder().code(200).body(
                """{"due":[{"order_id":"o9","amount_piastres":2500,"created_at":"2026-12-18T10:00:00Z"}]}""",
            ).build(),
        )

        val vm = OrderRequestViewModel(orderApi = orderApi, draftStore = draftStore, ioDispatcher = testDispatcher)
        advanceUntilIdle()
        vm.onRequestTextChanged("عيش")
        vm.onNextStep()
        vm.onNextStep()
        vm.onSubmitOrder()
        advanceUntilIdle()

        assertEquals("fine_unpaid", (vm.uiState.value.submitError as ApiError.GuardFailed).reason)
        assertEquals(2500L, vm.uiState.value.dueFinePiastres)
        assertNull(vm.uiState.value.sentOrderId)
    }
}
