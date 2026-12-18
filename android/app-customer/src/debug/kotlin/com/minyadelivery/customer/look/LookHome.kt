package com.minyadelivery.customer.look

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.DueFine
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.ErrandKind
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.GroceryItem
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.NotificationsPage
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
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.order.CustomerOrderFlow
import com.minyadelivery.feature.order.OrderRequestScreen
import com.minyadelivery.feature.order.OrderRequestViewModel
import com.minyadelivery.feature.order.RequestSentMoment
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow

/**
 * Debug only: the signed-in customer app (home and its tabs) on made-up data, no server.
 * Scenes: home (nothing running), home_live (a courier on the way), home_review (an order under review), home_fine
 * (a cancel fine is due).
 */
@Composable
fun LookHome(scene: String) {
    val context = LocalContext.current
    val town = remember { BundledTown(context) }
    val running = when (scene) {
        "home_live" -> sampleOrder(OrderState.ON_THE_WAY)
        "home_review" -> sampleOrder(OrderState.SUBMITTED)
        else -> null
    }
    val api = remember(scene) { LookHomeApi(running, dueFine = if (scene == "home_fine") 2_500L else null) }
    CustomerOrderFlow(
        authRepository = remember { LookHomeAuth() },
        orderApi = api,
        orderLive = OrderLive { emptyFlow() },
        town = town,
        draftStore = remember { LookDraftStore() },
    )
}

/** Debug only: the request steps on made-up data. Scenes: req1, req2, req2_shop, req3, sent, cat_food, cat_grocery, cat_parts, cat_papers. */
@Composable
fun LookRequest(scene: String) {
    if (scene == "sent") {
        RequestSentMoment(onContinue = {})
        return
    }
    val base = OrderDraft(
        idempotencyKey = "look",
        step = when (scene) {
            "req2", "req2_shop" -> 2
            "req3" -> 3
            else -> 1
        },
        requestText = "عيش بلدي 10 أرغفة وربع جبنة رومي",
        anyNearbyPlace = scene != "req2_shop",
        purchasePlaceText = if (scene == "req2_shop") "محل الترعة" else "",
        budgetPiastres = 15_000,
        selectedAddressId = ADDRESS.id,
    )
    val draft = when (scene) {
        "cat_food" -> base.copy(category = OrderCategory.FOOD, requestText = "2 كشري وسط، واحد من غير بصل", purchasePlaceText = "كشري التحرير", anyNearbyPlace = false)
        "cat_grocery" -> base.copy(category = OrderCategory.GROCERY, requestText = "", groceryItems = listOf(GroceryItem("لبن", "2 كيلو"), GroceryItem("سكر", "1 كيلو")))
        "cat_parts" -> base.copy(category = OrderCategory.PARTS, requestText = "", vehicle = "موتوسيكل حلاوة 150")
        "cat_papers" -> base.copy(category = OrderCategory.PAPERS, requestText = "تصوير 20 ورقة وش وضهر، وتجليد سلك", errandKind = ErrandKind.PRINT)
        else -> base
    }
    val store = remember {
        LookDraftStore().apply {
            saveSelectedAddressId(ADDRESS.id)
            save(draft)
        }
    }
    val vm = remember { OrderRequestViewModel(LookHomeApi(null), store, null) }
    OrderRequestScreen(viewModel = vm, onExitToHome = {}, onOpenAddressPicker = {}, onOrderCreated = { _, _ -> })
}

private val ADDRESS = CustomerAddress("a1", "شارع الجيش", "جنب الصيدلية", GeoPoint(30.5146, 31.3480), "وسط البلد", 2_000)

private fun sampleOrder(state: OrderState) = OrderSummary(
    id = "look-order",
    cityId = "qamh",
    state = state,
    version = 1,
    addressId = ADDRESS.id,
    zoneName = "وسط البلد",
    addressStreet = ADDRESS.street,
    addressLandmark = ADDRESS.landmark,
    requestText = "عيش بلدي 10 أرغفة وجبنة",
    purchasePlaceText = null,
    budgetPiastres = 15_000,
    deliveryFeePiastres = 2_000,
    quotedPricePiastres = if (state == OrderState.ON_THE_WAY) 12_500 else null,
    approvedPricePiastres = if (state == OrderState.ON_THE_WAY) 12_500 else null,
    paymentMethod = PaymentMethod.CASH,
    paymentState = PaymentState.UNPAID,
    needsClarification = false,
    question = null,
    answer = null,
    amountDuePiastres = if (state == OrderState.ON_THE_WAY) 14_500 else null,
    collectedPiastres = null,
    courierName = if (state == OrderState.ON_THE_WAY) "أحمد" else null,
    courierPhone = null,
    allowedActions = if (state == OrderState.SUBMITTED) listOf(OrderAction.CANCEL) else emptyList(),
    createdAt = "2026-12-15T10:00:00Z",
    updatedAt = "2026-12-15T10:05:00Z",
)

private class LookHomeApi(private val running: OrderSummary?, private val dueFine: Long? = null) : OrderApi {
    override suspend fun myFines() = Result.success(listOfNotNull(dueFine?.let { DueFine("old", it, "2026-12-18T10:00:00Z") }))
    override suspend fun getService() = Result.success(ServiceInfo("qamh", "القمح", listOf(PaymentMethod.CASH), 500_000, 18.0))
    override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> = none()
    override suspend fun listAddresses() = Result.success(listOf(ADDRESS))
    override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> = none()
    override suspend fun createUploadSlot(idempotencyKey: String, contentType: String, sizeBytes: Long): Result<UploadSlot> = none()
    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray, onProgress: (Float) -> Unit): Result<Unit> = none()
    override suspend fun createOrder(idempotencyKey: String, request: CreateOrderRequest): Result<CreatedOrder> = none()
    override suspend fun listOrders(): Result<List<OrderSummary>> = Result.success(listOfNotNull(running))
    override suspend fun getOrder(orderId: String): Result<OrderDetail> = none()
    override suspend fun sendCommand(orderId: String, idempotencyKey: String, action: OrderAction, expectedVersion: Int, payload: Map<String, String>): Result<OrderCommandResult> = none()
    override suspend fun listNotifications() = Result.success(NotificationsPage(2, emptyList()))

    private fun <T> none(): Result<T> = Result.failure(UnsupportedOperationException("look screen has no server"))
}

private class LookHomeAuth : AuthRepository {
    override val sessionState: StateFlow<SessionState> = MutableStateFlow(
        SessionState.SignedIn(AuthSession("t", "r", 1_900_000_000L, "look", "+201000000011", UserRole.CUSTOMER)),
    )
    override val sessionNotice: StateFlow<AuthError?> = MutableStateFlow(null)
    override fun consumeSessionNotice() = Unit
    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> = Result.failure(UnsupportedOperationException())
    override suspend fun verifySessionRole() = Unit
    override suspend fun signOut() = Unit
}

private class LookDraftStore : OrderDraftStore {
    private var draft: OrderDraft? = null
    private var addressId: String? = null
    override fun load() = draft
    override fun save(draft: OrderDraft) { this.draft = draft }
    override fun replace(idempotencyKey: String, draft: OrderDraft?): Boolean {
        val current = this.draft?.idempotencyKey == idempotencyKey
        if (current) this.draft = draft
        return current
    }
    override fun flush() = Unit
    override fun loadSelectedAddressId() = addressId
    override fun saveSelectedAddressId(addressId: String?) { this.addressId = addressId }
    override fun forSession(): OrderDraftStore = this
}
