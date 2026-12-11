package com.minyadelivery.customer

import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.TripPlanner
import com.minyadelivery.core.map.AssetStreetRouterSource
import com.minyadelivery.feature.order.CourierTrackingUi
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.DeviceConfigurationOverride
import androidx.compose.ui.test.FontScale
import androidx.compose.ui.test.ForcedSize
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.then
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.exifinterface.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.espresso.Espresso
import androidx.test.platform.app.InstrumentationRegistry
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.map.BundledMapStyle
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MinyaPointPickerMap
import com.minyadelivery.feature.order.AddressScreenMode
import com.minyadelivery.feature.order.AreaCheckUiState
import com.minyadelivery.feature.order.CustomerOrderFlow
import com.minyadelivery.feature.order.CustomerOrderHomeContent
import com.minyadelivery.feature.order.CustomerOrderHomeUiState
import com.minyadelivery.feature.order.DeliveryAddressContent
import com.minyadelivery.feature.order.DeliveryAddressUiState
import com.minyadelivery.feature.order.MyOrdersContent
import com.minyadelivery.feature.order.MyOrdersUiState
import com.minyadelivery.feature.order.OrderDetailContent
import com.minyadelivery.feature.order.OrderDetailScreen
import com.minyadelivery.feature.order.OrderDetailUiState
import com.minyadelivery.feature.order.OrderDetailViewModel
import com.minyadelivery.feature.order.OrderRequestContent
import com.minyadelivery.feature.order.OrderRequestUiState
import com.minyadelivery.feature.order.PhotoProcessor
import java.io.File
import java.io.FileOutputStream
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

internal fun sampleServiceInfo(): ServiceInfo = ServiceInfo(
    cityId = "10000000-0000-4000-8000-000000000001",
    cityName = "منيا القمح",
    paymentMethods = listOf(PaymentMethod.CASH),
    maxBudgetPiastres = 50_000L,
    courierSpeedKmh = 18.0,
)

internal fun sampleAddresses(): List<CustomerAddress> = listOf(
    CustomerAddress(
        id = "addr-1",
        street = "شارع سعد زغلول",
        landmark = "عمارة 14، قدام مخبز الأمل",
        point = GeoPoint(30.51193, 31.34654),
        zoneName = "وسط البلد",
        deliveryFeePiastres = 2500L,
    ),
    CustomerAddress(
        id = "addr-2",
        street = "طريق الزقازيق",
        landmark = null,
        point = GeoPoint(30.58000, 31.45000),
        zoneName = null,
        deliveryFeePiastres = null,
    ),
)

internal fun sampleOrders(): List<OrderSummary> = listOf(
    OrderSummary(
        id = "order-last-1",
        cityId = "10000000-0000-4000-8000-000000000001",
        state = OrderState.DELIVERED,
        version = 9,
        addressId = "addr-1",
        zoneName = "وسط البلد",
        addressStreet = "شارع سعد زغلول",
        addressLandmark = "عمارة 14",
        requestText = "عيش بلدي وجبنة قديمة",
        purchasePlaceText = "فرن البلد",
        budgetPiastres = 6000L,
        deliveryFeePiastres = 2500L,
        quotedPricePiastres = 6000L,
        approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID,
        needsClarification = false,
        question = null,
        answer = null,
        amountDuePiastres = 8500L,
        collectedPiastres = 8500L,
        courierName = "كريم",
        courierPhone = null,
        allowedActions = emptyList(),
        createdAt = "2026-12-10T16:40:00Z",
        updatedAt = "2026-12-10T17:10:00Z",
    ),
    OrderSummary(
        id = "order-unavail-2",
        cityId = "10000000-0000-4000-8000-000000000001",
        state = OrderState.UNAVAILABLE,
        version = 3,
        addressId = "addr-1",
        zoneName = "وسط البلد",
        addressStreet = "شارع سعد زغلول",
        addressLandmark = null,
        requestText = "كشاكيل رسم A3 + ألوان خشب",
        purchasePlaceText = "مكتبة المحطة",
        budgetPiastres = 8000L,
        deliveryFeePiastres = 2500L,
        quotedPricePiastres = null,
        approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID,
        needsClarification = false,
        question = null,
        answer = null,
        amountDuePiastres = null,
        collectedPiastres = null,
        courierName = null,
        courierPhone = null,
        allowedActions = emptyList(),
        createdAt = "2026-12-09T12:10:00Z",
        updatedAt = "2026-12-09T12:20:00Z",
    ),
)

internal fun sampleOrderDetail(
    id: String = "order-4082",
    state: OrderState = OrderState.SUBMITTED,
    version: Int = 1,
    needsClarification: Boolean = false,
    question: String? = null,
    quotedPricePiastres: Long? = null,
    courierName: String? = null,
    allowedActions: List<OrderAction> = listOf(OrderAction.CANCEL),
): OrderDetail = OrderDetail(
    id = id,
    cityId = "10000000-0000-4000-8000-000000000001",
    state = state,
    version = version,
    addressId = "addr-1",
    zoneName = "وسط البلد",
    addressStreet = "شارع سعد زغلول",
    addressLandmark = "عمارة 14، قدام مخبز الأمل",
    addressPoint = GeoPoint(30.51193, 31.34654),
    requestText = "فلتر زيت موتور + بوجيهين، ولو النوع العادي خلصان هات نفس المقاس",
    purchasePlaceText = "محل قطع غيار الترعة - شارع الرشيدي",
    purchasePoint = GeoPoint(30.51050, 31.34520),
    budgetPiastres = 12_000L,
    deliveryFeePiastres = 2500L,
    quotedPricePiastres = quotedPricePiastres,
    approvedPricePiastres = null,
    paymentMethod = PaymentMethod.CASH,
    paymentState = PaymentState.UNPAID,
    needsClarification = needsClarification,
    question = question,
    answer = null,
    amountDuePiastres = if (state == OrderState.PURCHASED || state == OrderState.ON_THE_WAY) 19_000L else null,
    collectedPiastres = null,
    courierName = courierName,
    courierPhone = if (courierName != null) "+201099998877" else null,
    allowedActions = allowedActions,
    photos = emptyList(),
    createdAt = "2026-12-11T10:00:00Z",
    updatedAt = "2026-12-11T10:15:00Z",
)

internal class InMemoryOrderDraftStore : OrderDraftStore {
    private var draft: OrderDraft? = null
    private var selectedAddressId: String? = null
    override fun load(): OrderDraft? = draft
    override fun save(draft: OrderDraft) { this.draft = draft }
    override fun replace(idempotencyKey: String, draft: OrderDraft?): Boolean {
        val current = this.draft?.idempotencyKey == idempotencyKey
        if (current) this.draft = draft
        return current
    }
    override fun flush() = Unit
    override fun forSession(): OrderDraftStore = this
    override fun loadSelectedAddressId(): String? = selectedAddressId
    override fun saveSelectedAddressId(addressId: String?) { selectedAddressId = addressId }
}

internal class FakeSignedInCustomerAuthRepository : AuthRepository {
    private val _sessionState = MutableStateFlow<SessionState>(
        SessionState.SignedIn(
            AuthSession(
                accessToken = "jwt-customer",
                refreshToken = "ref-customer",
                expiresAtEpochSeconds = 1_900_000_000L,
                userId = "u-1",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        ),
    )
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()
    private val _notice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _notice.asStateFlow()
    override fun consumeSessionNotice() { _notice.value = null }
    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> =
        Result.failure(AuthError.InvalidOtp)
    override suspend fun verifySessionRole() {}
    override suspend fun signOut() { _sessionState.value = SessionState.SignedOut }
}

internal class FakeOrderApi(
    var offline: Boolean = false,
    var areaCheckResult: ServiceAreaCheck = ServiceAreaCheck.Inside("وسط البلد", 2500L),
    var addresses: MutableList<CustomerAddress> = sampleAddresses().toMutableList(),
    var orders: MutableList<OrderSummary> = sampleOrders().toMutableList(),
    var detailsById: MutableMap<String, OrderDetail> = mutableMapOf(),
) : OrderApi {
    val recordedCommands = mutableListOf<Pair<OrderAction, Map<String, String>>>()

    override suspend fun getService(): Result<ServiceInfo> =
        if (offline) Result.failure(ApiError.Offline) else Result.success(sampleServiceInfo())

    override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> =
        if (offline) Result.failure(ApiError.Offline) else Result.success(areaCheckResult)

    override suspend fun listAddresses(): Result<List<CustomerAddress>> =
        if (offline) Result.failure(ApiError.Offline) else Result.success(addresses.toList())

    override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> {
        if (offline) return Result.failure(ApiError.Offline)
        val created = CreatedAddress(
            id = "addr-new-${addresses.size + 1}",
            cityId = request.cityId,
            customerId = "u-1",
            street = request.street,
            landmark = request.landmark,
            createdAt = "2026-12-11T10:30:00Z",
        )
        return Result.success(created)
    }

    override suspend fun createUploadSlot(
        idempotencyKey: String,
        contentType: String,
        sizeBytes: Long,
    ): Result<UploadSlot> = if (offline) {
        Result.failure(ApiError.Offline)
    } else {
        Result.success(UploadSlot("o-new", "orders/o-new/1.jpg", "https://local/upload", "2026-12-11T12:00:00Z"))
    }

    override suspend fun uploadPhotoBytes(
        uploadUrl: String,
        contentType: String,
        bytes: ByteArray,
        onProgress: (Float) -> Unit,
    ): Result<Unit> = if (offline) Result.failure(ApiError.Offline) else {
        onProgress(1f)
        Result.success(Unit)
    }

    override suspend fun createOrder(
        idempotencyKey: String,
        request: CreateOrderRequest,
    ): Result<CreatedOrder> {
        if (offline) return Result.failure(ApiError.Offline)
        val id = "order-created-1"
        val detail = sampleOrderDetail(
            id = id,
            state = OrderState.SUBMITTED,
            version = 1,
            allowedActions = listOf(OrderAction.CANCEL),
        ).copy(
            requestText = request.requestText,
            purchasePlaceText = request.purchasePlaceText,
            purchasePoint = request.purchasePoint,
            budgetPiastres = request.budgetPiastres,
            paymentMethod = request.paymentMethod,
        )
        detailsById[id] = detail
        return Result.success(
            CreatedOrder(
                id = id,
                state = OrderState.SUBMITTED,
                version = 1,
                zoneId = "z-1",
                budgetPiastres = request.budgetPiastres,
                deliveryFeePiastres = 2500L,
                paymentMethod = request.paymentMethod,
                paymentState = PaymentState.UNPAID,
                eventId = "ev-1",
            ),
        )
    }

    override suspend fun listOrders(): Result<List<OrderSummary>> =
        if (offline) Result.failure(ApiError.Offline) else Result.success(orders.toList())

    override suspend fun getOrder(orderId: String): Result<OrderDetail> {
        if (offline) return Result.failure(ApiError.Offline)
        val detail = detailsById[orderId] ?: sampleOrderDetail(id = orderId)
        return Result.success(detail)
    }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: OrderAction,
        expectedVersion: Int,
        payload: Map<String, String>,
    ): Result<OrderCommandResult> {
        if (offline) return Result.failure(ApiError.Offline)
        recordedCommands.add(action to payload)
        val current = detailsById[orderId] ?: sampleOrderDetail(id = orderId)
        val updated = when (action) {
            OrderAction.ANSWER_CLARIFICATION -> current.copy(
                version = current.version + 1,
                needsClarification = false,
                answer = payload["answer"],
                allowedActions = listOf(OrderAction.CANCEL),
            )

            OrderAction.APPROVE_PRICE -> current.copy(
                version = current.version + 1,
                approvedPricePiastres = current.quotedPricePiastres,
                allowedActions = listOf(OrderAction.CANCEL),
            )

            OrderAction.CANCEL -> current.copy(
                state = OrderState.CANCELLED,
                version = current.version + 1,
                allowedActions = emptyList(),
            )
        }
        detailsById[orderId] = updated
        return Result.success(
            OrderCommandResult(
                id = updated.id,
                state = updated.state,
                version = updated.version,
                budgetPiastres = updated.budgetPiastres,
                deliveryFeePiastres = updated.deliveryFeePiastres,
                quotedPricePiastres = updated.quotedPricePiastres,
                approvedPricePiastres = updated.approvedPricePiastres,
                needsClarification = updated.needsClarification,
                amountDuePiastres = updated.amountDuePiastres,
                collectedPiastres = updated.collectedPiastres,
                eventId = "ev-${updated.version}",
            ),
        )
    }
}

@RunWith(AndroidJUnit4::class)
class CustomerOrderUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    /** Types and puts the keyboard away: while it slides, a tap lands where the button was a moment ago. */
    private fun typeInto(tag: String, text: String) {
        composeRule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
        Espresso.closeSoftKeyboard()
        composeRule.waitForIdle()
    }

    @Test
    fun fullRequestThreeStepsToWaiting() {
        val api = FakeOrderApi()
        val draftStore = InMemoryOrderDraftStore()
        composeRule.setContent {
            MinyaTheme {
                CustomerOrderFlow(
                    authRepository = FakeSignedInCustomerAuthRepository(),
                    orderApi = api,
                    draftStore = draftStore,
                )
            }
        }

        // Home: 5 categories, main button "اكتب طلبك"
        composeRule.onNodeWithTag("customer_home_root").assertIsDisplayed()
        composeRule.onNodeWithText("اكتب طلبك").assertIsDisplayed()
        composeRule.onNodeWithTag("home_write_order_button").performClick()

        // Step 1: What (NO voice button!)
        composeRule.onNodeWithTag("order_request_root_step_1").assertIsDisplayed()
        composeRule.onNodeWithText("رسالة صوتية").assertDoesNotExist()
        typeInto("request_text_input", "فلتر زيت موتور + بوجيهين")
        composeRule.onNodeWithTag("request_next_button").performClick()

        // Step 2: Where
        composeRule.onNodeWithTag("order_request_root_step_2").assertIsDisplayed()
        typeInto("request_place_input", "محل قطع غيار الترعة")
        composeRule.onNodeWithTag("request_next_button").performClick()

        // Step 3: Budget & Payment (step by 5 EGP, server fee & limit shown)
        composeRule.onNodeWithTag("order_request_root_step_3").assertIsDisplayed()
        composeRule.onNodeWithTag("budget_plus_button").performClick()
        composeRule.onNodeWithText("كاش عند الاستلام").assertIsDisplayed()
        composeRule.onNodeWithTag("request_submit_button").performClick()

        // Tap/wait through Request Sent moment -> lands on Order Detail waiting for review
        composeRule.waitUntil(timeoutMillis = 5_000L) {
            runCatching {
                composeRule.onNodeWithTag("order_detail_root").assertIsDisplayed()
                true
            }.getOrDefault(false)
        }
        composeRule.onNodeWithText("بنراجع طلبك").assertIsDisplayed()
    }

    @Test
    fun questionAnsweredClearsClarificationAndReloadsWaiting() {
        val orderId = "order-clarify-1"
        val api = FakeOrderApi(
            detailsById = mutableMapOf(
                orderId to sampleOrderDetail(
                    id = orderId,
                    state = OrderState.IN_REVIEW,
                    version = 2,
                    needsClarification = true,
                    question = "هل تقصد فلتر الزيت العادي مقاس 150 سي سي؟",
                    allowedActions = listOf(OrderAction.ANSWER_CLARIFICATION, OrderAction.CANCEL),
                ),
            ),
        )
        val vm = OrderDetailViewModel(orderId = orderId, orderApi = api, pollIntervalMs = 60_000L)
        composeRule.setContent {
            MinyaTheme {
                OrderDetailScreen(viewModel = vm, onBack = {}, onOrderAgain = {})
            }
        }

        composeRule.onNodeWithText("هل تقصد فلتر الزيت العادي مقاس 150 سي سي؟").assertIsDisplayed()
        typeInto("clarification_answer_input", "أيوه مقاس 150 سي سي")
        composeRule.onNodeWithTag("clarification_submit_button").performScrollTo().performClick()

        composeRule.waitUntil(timeoutMillis = 5_000L) {
            api.recordedCommands.any { it.first == OrderAction.ANSWER_CLARIFICATION }
        }
        composeRule.onNodeWithText("بنراجع طلبك").assertIsDisplayed()
        assertEquals("أيوه مقاس 150 سي سي", api.recordedCommands.first().second["answer"])
    }

    @Test
    fun priceAboveBudgetApprovedAndRefused() {
        val approveId = "order-price-approve"
        val apiApprove = FakeOrderApi(
            detailsById = mutableMapOf(
                approveId to sampleOrderDetail(
                    id = approveId,
                    state = OrderState.PRICE_PENDING,
                    version = 5,
                    quotedPricePiastres = 16_500L,
                    courierName = "كريم",
                    allowedActions = listOf(OrderAction.APPROVE_PRICE, OrderAction.CANCEL),
                ),
            ),
        )
        val vmApprove = OrderDetailViewModel(orderId = approveId, orderApi = apiApprove, pollIntervalMs = 60_000L)
        composeRule.setContent {
            MinyaTheme {
                OrderDetailScreen(viewModel = vmApprove, onBack = {}, onOrderAgain = {})
            }
        }

        composeRule.onAllNodesWithText("120 ج.م")[0].assertIsDisplayed()
        composeRule.onNodeWithText("165 ج.م").assertIsDisplayed()
        composeRule.onNodeWithText("190 ج.م").assertIsDisplayed()
        composeRule.onNodeWithTag("price_approve_button").performScrollTo().performClick()

        composeRule.waitUntil(timeoutMillis = 5_000L) {
            apiApprove.recordedCommands.any { it.first == OrderAction.APPROVE_PRICE }
        }
        composeRule.onNodeWithText("كريم بيكمل الشراء").assertIsDisplayed()
    }

    @Test
    fun priceRefusedAsksOnceWithMoneyNoticeAndCancels() {
        val refuseId = "order-price-refuse"
        val apiRefuse = FakeOrderApi(
            detailsById = mutableMapOf(
                refuseId to sampleOrderDetail(
                    id = refuseId,
                    state = OrderState.PRICE_PENDING,
                    version = 5,
                    quotedPricePiastres = 16_500L,
                    courierName = "كريم",
                    allowedActions = listOf(OrderAction.APPROVE_PRICE, OrderAction.CANCEL),
                ),
            ),
        )
        val vmRefuse = OrderDetailViewModel(orderId = refuseId, orderApi = apiRefuse, pollIntervalMs = 60_000L)
        composeRule.setContent {
            MinyaTheme {
                OrderDetailScreen(viewModel = vmRefuse, onBack = {}, onOrderAgain = {})
            }
        }

        composeRule.onNodeWithTag("price_refuse_button").performScrollTo().performClick()
        composeRule.onNodeWithTag("cancel_confirm_dialog").assertIsDisplayed()
        composeRule.onNodeWithText("لو لغيت الطلب دلوقتي، مفيش أي مبلغ اتخصم منك.").assertIsDisplayed()
        composeRule.onNodeWithTag("cancel_confirm_yes_button").performClick()

        composeRule.waitUntil(timeoutMillis = 5_000L) {
            apiRefuse.recordedCommands.any { it.first == OrderAction.CANCEL }
        }
        composeRule.onNodeWithText("تم إلغاء الطلب").assertIsDisplayed()
    }

    @Test
    fun outsideServiceAreaBlocksBeforeStreetEntry() {
        val api = FakeOrderApi(
            areaCheckResult = ServiceAreaCheck.Outside,
            addresses = mutableListOf(),
        )
        composeRule.setContent {
            MinyaTheme {
                CustomerOrderFlow(
                    authRepository = FakeSignedInCustomerAuthRepository(),
                    orderApi = api,
                    draftStore = InMemoryOrderDraftStore(),
                )
            }
        }

        composeRule.onNodeWithTag("home_address_pill").performClick()
        composeRule.onNodeWithTag("address_outside_banner").assertIsDisplayed()
        composeRule.onNodeWithTag("address_street_input").assertDoesNotExist()
        composeRule.onNodeWithTag("address_save_button").assertIsNotEnabled()
    }

    @Test
    fun offlineInEachStepShowsOfflineBanner() {
        val api = FakeOrderApi(offline = true)
        val draftStore = InMemoryOrderDraftStore()
        composeRule.setContent {
            MinyaTheme {
                CustomerOrderFlow(
                    authRepository = FakeSignedInCustomerAuthRepository(),
                    orderApi = api,
                    draftStore = draftStore,
                )
            }
        }

        // Home offline
        composeRule.onNodeWithTag("home_error_banner").assertIsDisplayed()

        // Address offline
        composeRule.onNodeWithTag("home_address_pill").performClick()
        composeRule.onNodeWithTag("address_load_error").assertIsDisplayed()
        composeRule.onNodeWithTag("address_back_button").performClick()

        // My orders offline
        composeRule.onNodeWithTag("home_my_orders_button").performClick()
        composeRule.onNodeWithTag("my_orders_error_banner").assertIsDisplayed()
        composeRule.onNodeWithTag("my_orders_back_button").performClick()

        // Request steps -> offline on step 3
        composeRule.onNodeWithTag("home_write_order_button").performClick()
        typeInto("request_text_input", "طلب في وضع الأوفلاين")
        composeRule.onNodeWithTag("request_next_button").performClick()
        composeRule.onNodeWithTag("request_next_button").performClick()
        composeRule.onNodeWithTag("request_config_error").assertIsDisplayed()
    }

    @Test
    fun photoProcessorStripsGpsExifAndCompressesUnder2Mb() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val srcFile = File(context.cacheDir, "test_with_gps.jpg")
        val bmp = Bitmap.createBitmap(2400, 1800, Bitmap.Config.ARGB_8888)
        FileOutputStream(srcFile).use { out ->
            bmp.compress(Bitmap.CompressFormat.JPEG, 95, out)
        }
        bmp.recycle()

        // Write GPS EXIF coordinates into source image
        ExifInterface(srcFile.absolutePath).apply {
            setAttribute(ExifInterface.TAG_GPS_LATITUDE, "30/1,30/1,42/1")
            setAttribute(ExifInterface.TAG_GPS_LATITUDE_REF, "N")
            setAttribute(ExifInterface.TAG_GPS_LONGITUDE, "31/1,20/1,47/1")
            setAttribute(ExifInterface.TAG_GPS_LONGITUDE_REF, "E")
            saveAttributes()
        }

        val processed = runBlocking {
            PhotoProcessor.processUri(context, Uri.fromFile(srcFile)).getOrThrow()
        }
        try {
            assertTrue(
                "Processed photo must be strictly under 2 MB",
                processed.sizeBytes in 1L until MoneyFormatter.MAX_PHOTO_BYTES,
            )
            val outExif = ExifInterface(processed.localFilePath)
            assertNull("GPS latitude must be stripped", outExif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
            assertNull("GPS longitude must be stripped", outExif.getAttribute(ExifInterface.TAG_GPS_LONGITUDE))
        } finally {
            srcFile.delete()
            PhotoProcessor.cleanupFile(processed.localFilePath)
        }
    }

    @Test
    fun captureAllOrderScreensAndStatesAtNormal360AndLargestFont() {
        val shotsDir = File(
            InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
            "shots",
        ).apply { mkdirs() }

        val addr = sampleAddresses().first()
        val runningOrder = sampleOrders().first().copy(
            id = "order-running-1",
            state = OrderState.IN_REVIEW,
            requestText = "فلتر زيت موتور + بوجيهين",
        )
        val svc = sampleServiceInfo()
        val baseDraft = OrderDraft(
            idempotencyKey = "550e8400-e29b-41d4-a716-446655440000",
            step = 1,
            requestText = "فلتر زيت موتور + بوجيهين، ولو النوع العادي خلصان هات نفس المقاس من غير زيادة كبيرة.",
            purchasePlaceText = "محل قطع غيار الترعة - شارع الرشيدي",
            budgetPiastres = 12_000L,
            paymentMethod = PaymentMethod.CASH,
            selectedAddressId = addr.id,
        )

        // Live tracking: the courier on the way to the customer, along real streets of the bundled map.
        val trackOrder = sampleOrderDetail(state = OrderState.ON_THE_WAY, courierName = "كريم", allowedActions = emptyList())
        val nowMs = System.currentTimeMillis()
        val trackFixes = listOf(
            CourierFix(nowMs - 9_000, GeoPoint(30.50990, 31.34380), 60, 5.5, 5),
            CourierFix(nowMs - 7_000, GeoPoint(30.51010, 31.34420), 60, 5.5, 5),
            CourierFix(nowMs - 5_000, GeoPoint(30.51030, 31.34460), 60, 5.5, 5),
        )
        val trackRouter = runBlocking {
            AssetStreetRouterSource(InstrumentationRegistry.getInstrumentation().targetContext).router()
        }
        val trackStop = TripPlanner.nextStop(trackOrder.state, trackOrder.purchasePoint, trackOrder.addressPoint)!!
        val trackTrip = trackRouter?.let { TripPlanner.plan(it, trackFixes.last().point, trackStop) }
        val liveTracking = CourierTrackingUi(
            link = TrackingLink.LIVE,
            fixes = trackFixes,
            fixesVersion = 1,
            fixesReceivedAtMs = nowMs,
            trip = trackTrip,
            progress = trackTrip?.let { TripPlanner.progress(it, trackFixes.last().point, svc.courierSpeedKmh) },
        )
        fun trackingScreen(order: OrderDetail, tracking: CourierTrackingUi): @Composable () -> Unit = {
            OrderDetailContent(
                state = OrderDetailUiState(order = order, isLoading = false, tracking = tracking),
                onBack = {},
                onRefresh = {},
                onAnswerChanged = {},
                onSubmitAnswer = {},
                onApprovePrice = {},
                onRequestCancel = {},
                onDismissCancelDialog = {},
                onConfirmCancel = {},
                onOrderAgain = {},
            )
        }

        val screens: List<Pair<String, @Composable () -> Unit>> = listOf(
            "order-home" to {
                CustomerOrderHomeContent(
                    state = CustomerOrderHomeUiState(
                        currentAddress = addr,
                        lastFinishedOrder = sampleOrders().first(),
                        isLoading = false,
                    ),
                    onWriteOrder = {},
                    onSelectCategory = {},
                    onOpenAddressPicker = {},
                    onOpenMyOrders = {},
                    onOpenOrderDetail = {},
                    onOrderAgain = {},
                    onRetry = {},
                    onSignOut = {},
                )
            },
            "order-home-running" to {
                CustomerOrderHomeContent(
                    state = CustomerOrderHomeUiState(
                        currentAddress = addr,
                        runningOrder = runningOrder,
                        isLoading = false,
                    ),
                    onWriteOrder = {},
                    onSelectCategory = {},
                    onOpenAddressPicker = {},
                    onOpenMyOrders = {},
                    onOpenOrderDetail = {},
                    onOrderAgain = {},
                    onRetry = {},
                    onSignOut = {},
                )
            },
            "order-req-step1" to {
                OrderRequestContent(
                    state = OrderRequestUiState(
                        draft = baseDraft.copy(step = 1),
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        isLoadingConfig = false,
                    ),
                    onBack = {},
                    onRequestTextChanged = {},
                    onPickGalleryPhoto = {},
                    onTakeCameraPhoto = {},
                    onRemoveAttachment = {},
                    onRetryAttachment = {},
                    onPurchasePlaceTextChanged = {},
                    onSelectAnyNearby = {},
                    onToggleMapPicker = {},
                    onPurchasePointPicked = {},
                    onClearPurchasePoint = {},
                    onBudgetStep = {},
                    onBudgetTextChanged = {},
                    onSelectPaymentMethod = {},
                    onOpenAddressPicker = {},
                    onRetryConfig = {},
                    onNextStep = {},
                    onSubmitOrder = {},
                )
            },
            "order-req-step2" to {
                OrderRequestContent(
                    state = OrderRequestUiState(
                        draft = baseDraft.copy(step = 2, purchasePoint = GeoPoint(30.51193, 31.34654)),
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        isLoadingConfig = false,
                        showMapPickerInStep2 = true,
                    ),
                    onBack = {},
                    onRequestTextChanged = {},
                    onPickGalleryPhoto = {},
                    onTakeCameraPhoto = {},
                    onRemoveAttachment = {},
                    onRetryAttachment = {},
                    onPurchasePlaceTextChanged = {},
                    onSelectAnyNearby = {},
                    onToggleMapPicker = {},
                    onPurchasePointPicked = {},
                    onClearPurchasePoint = {},
                    onBudgetStep = {},
                    onBudgetTextChanged = {},
                    onSelectPaymentMethod = {},
                    onOpenAddressPicker = {},
                    onRetryConfig = {},
                    onNextStep = {},
                    onSubmitOrder = {},
                )
            },
            "order-req-step3" to {
                OrderRequestContent(
                    state = OrderRequestUiState(
                        draft = baseDraft.copy(step = 3),
                        budgetText = "120",
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        isLoadingConfig = false,
                    ),
                    onBack = {},
                    onRequestTextChanged = {},
                    onPickGalleryPhoto = {},
                    onTakeCameraPhoto = {},
                    onRemoveAttachment = {},
                    onRetryAttachment = {},
                    onPurchasePlaceTextChanged = {},
                    onSelectAnyNearby = {},
                    onToggleMapPicker = {},
                    onPurchasePointPicked = {},
                    onClearPurchasePoint = {},
                    onBudgetStep = {},
                    onBudgetTextChanged = {},
                    onSelectPaymentMethod = {},
                    onOpenAddressPicker = {},
                    onRetryConfig = {},
                    onNextStep = {},
                    onSubmitOrder = {},
                )
            },
            "order-address-list" to {
                DeliveryAddressContent(
                    state = DeliveryAddressUiState(
                        mode = AddressScreenMode.LIST,
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        selectedAddressId = addr.id,
                        isLoading = false,
                    ),
                    onBack = {},
                    onRetryLoad = {},
                    onOpenAddNew = {},
                    onSelectSaved = {},
                    onMapCenterChanged = {},
                    onMyLocationClick = {},
                    onStreetChanged = {},
                    onLandmarkChanged = {},
                    onSaveNewAddress = {},
                )
            },
            "order-address-inside" to {
                DeliveryAddressContent(
                    state = DeliveryAddressUiState(
                        mode = AddressScreenMode.ADD_NEW,
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        isLoading = false,
                        areaCheck = AreaCheckUiState.Inside("وسط البلد", 2500L),
                        streetInput = "شارع سعد زغلول",
                        landmarkInput = "عمارة 14، قدام مخبز الأمل",
                    ),
                    onBack = {},
                    onRetryLoad = {},
                    onOpenAddNew = {},
                    onSelectSaved = {},
                    onMapCenterChanged = {},
                    onMyLocationClick = {},
                    onStreetChanged = {},
                    onLandmarkChanged = {},
                    onSaveNewAddress = {},
                )
            },
            "order-address-outside" to {
                DeliveryAddressContent(
                    state = DeliveryAddressUiState(
                        mode = AddressScreenMode.ADD_NEW,
                        serviceInfo = svc,
                        addresses = sampleAddresses(),
                        isLoading = false,
                        areaCheck = AreaCheckUiState.Outside,
                    ),
                    onBack = {},
                    onRetryLoad = {},
                    onOpenAddNew = {},
                    onSelectSaved = {},
                    onMapCenterChanged = {},
                    onMyLocationClick = {},
                    onStreetChanged = {},
                    onLandmarkChanged = {},
                    onSaveNewAddress = {},
                )
            },
            "order-detail-waiting" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(state = OrderState.SUBMITTED),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-question" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(
                            state = OrderState.IN_REVIEW,
                            needsClarification = true,
                            question = "هل تقصد فلتر الزيت العادي مقاس 150 سي سي ولا النوع الأصلي؟",
                            allowedActions = listOf(OrderAction.ANSWER_CLARIFICATION, OrderAction.CANCEL),
                        ),
                        answerInput = "فلتر الزيت العادي مقاس 150 سي سي كفاية.",
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-approved" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(state = OrderState.APPROVED),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-buying" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(state = OrderState.AT_SOURCE, courierName = "كريم"),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-price" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(
                            state = OrderState.PRICE_PENDING,
                            quotedPricePiastres = 16_500L,
                            courierName = "كريم",
                            allowedActions = listOf(OrderAction.APPROVE_PRICE, OrderAction.CANCEL),
                        ),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-unavailable" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(state = OrderState.UNAVAILABLE, allowedActions = emptyList()),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-cancelled" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = sampleOrderDetail(state = OrderState.CANCELLED, allowedActions = emptyList()),
                        isLoading = false,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-detail-offline" to {
                OrderDetailContent(
                    state = OrderDetailUiState(
                        order = null,
                        isLoading = false,
                        error = ApiError.Offline,
                    ),
                    onBack = {},
                    onRefresh = {},
                    onAnswerChanged = {},
                    onSubmitAnswer = {},
                    onApprovePrice = {},
                    onRequestCancel = {},
                    onDismissCancelDialog = {},
                    onConfirmCancel = {},
                    onOrderAgain = {},
                )
            },
            "order-track-live" to trackingScreen(trackOrder, liveTracking),
            "order-track-waiting" to trackingScreen(
                trackOrder.copy(state = OrderState.ACCEPTED, amountDuePiastres = null),
                CourierTrackingUi(link = TrackingLink.LIVE),
            ),
            "order-track-lost" to trackingScreen(trackOrder, liveTracking.copy(lost = true)),
            "order-track-arrived" to trackingScreen(trackOrder.copy(state = OrderState.ARRIVED), liveTracking),
            "order-my-orders" to {
                MyOrdersContent(
                    state = MyOrdersUiState(orders = sampleOrders(), isLoading = false),
                    onBack = {},
                    onRetry = {},
                    onOpenOrder = {},
                    onStartNewOrder = {},
                )
            },
            "order-my-orders-empty" to {
                MyOrdersContent(
                    state = MyOrdersUiState(orders = emptyList(), isLoading = false),
                    onBack = {},
                    onRetry = {},
                    onOpenOrder = {},
                    onStartNewOrder = {},
                )
            },
        )

        var activeIndex by mutableIntStateOf(0)
        var activeMode by mutableStateOf("normal")

        composeRule.setContent {
            val content: @Composable () -> Unit = {
                MinyaTheme {
                    screens[activeIndex].second()
                }
            }
            when (activeMode) {
                "360dp" -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 740.dp)) then
                        DeviceConfigurationOverride.FontScale(1.0f),
                ) { content() }
                "largest" -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 740.dp)) then
                        DeviceConfigurationOverride.FontScale(2.0f),
                ) { content() }
                else -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.FontScale(1.0f),
                ) { content() }
            }
        }

        val mapScreens = setOf(
            "order-req-step2",
            "order-address-inside",
            "order-address-outside",
            "order-detail-waiting",
            "order-detail-question",
            "order-detail-approved",
            "order-detail-buying",
            "order-detail-price",
            "order-detail-unavailable",
            "order-detail-cancelled",
            "order-track-live",
            "order-track-waiting",
            "order-track-lost",
            "order-track-arrived",
        )
        val modes = listOf("normal", "360dp", "largest")
        for (mode in modes) {
            for (idx in screens.indices) {
                val name = screens[idx].first
                composeRule.runOnIdle {
                    activeMode = mode
                    activeIndex = idx
                }
                composeRule.waitForIdle()
                if (name in mapScreens) {
                    // Let MapLibre Native load offline GeoJSON & buildings before capturing
                    Thread.sleep(1_400L)
                    composeRule.waitForIdle()
                }
                val bitmap = composeRule.onRoot().captureToImage().asAndroidBitmap()
                val outFile = File(shotsDir, "${name}_${mode}.png")
                FileOutputStream(outFile).use { out ->
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
                }
                assertTrue("Expected non-empty screenshot ${outFile.name}", outFile.length() > 0L)
            }
        }

        val uiAuto = InstrumentationRegistry.getInstrumentation().uiAutomation
        uiAuto.executeShellCommand("mkdir -p /data/local/tmp/minya-shots").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
        }
        for (file in shotsDir.listFiles().orEmpty()) {
            uiAuto.executeShellCommand("cp ${file.absolutePath} /data/local/tmp/minya-shots/${file.name}").use { pfd ->
                android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
            }
        }
    }

    @Test
    fun measureOffline3dMapFrameTimes() {
        val uiAuto = InstrumentationRegistry.getInstrumentation().uiAutomation
        val pkg = InstrumentationRegistry.getInstrumentation().targetContext.packageName
        uiAuto.executeShellCommand("dumpsys gfxinfo $pkg reset").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
        }

        composeRule.setContent {
            MinyaTheme {
                MinyaPointPickerMap(
                    initialPoint = BundledMapStyle.MINYA_CENTER,
                    pinKind = MapPinKind.CUSTOMER,
                    onCenterChanged = {},
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        composeRule.waitForIdle()
        Thread.sleep(1_500L)

        // Pan map 6 times to exercise 3D building extrusion & label rendering
        repeat(6) { i ->
            val dx = if (i % 2 == 0) 240f else -240f
            val dy = if (i % 3 == 0) 180f else -180f
            composeRule.onNodeWithTag("minya_point_picker_map").performTouchInput {
                swipe(
                    start = center,
                    end = Offset(center.x + dx, center.y + dy),
                    durationMillis = 320L,
                )
            }
            Thread.sleep(250L)
        }
        composeRule.waitForIdle()

        val gfxText = uiAuto.executeShellCommand("dumpsys gfxinfo $pkg").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes().decodeToString()
        }
        val outFile = File(
            InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
            "map-gfxinfo.txt",
        )
        outFile.writeText(gfxText)
        uiAuto.executeShellCommand("mkdir -p /data/local/tmp/minya-shots").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
        }
        uiAuto.executeShellCommand("cp ${outFile.absolutePath} /data/local/tmp/minya-shots/map-gfxinfo.txt").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
        }
        assertTrue("Expected gfxinfo frame summary", gfxText.contains("Total frames rendered"))
    }
}
