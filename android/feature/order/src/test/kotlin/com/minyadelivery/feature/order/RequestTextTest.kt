package com.minyadelivery.feature.order

import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.ErrandKind
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.GroceryItem
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.Substitution
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.UploadStatus
import java.nio.file.Files
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private val LABELS = RequestLabels(
    itemLine = "%1\$s - %2\$s",
    substitutionNearest = "missing: nearest",
    substitutionCallFirst = "missing: call",
    vehicleLine = "vehicle: %1\$s",
    partInPhoto = "the part in the photo",
    errandLine = "errand: %1\$s",
    errandKinds = mapOf(ErrandKind.PRINT to "print", ErrandKind.POST to "post", ErrandKind.SHIPPING to "shipping", ErrandKind.OTHER to "other"),
)

class RequestTextTest {
    private val base = OrderDraft(idempotencyKey = "k")

    @Test
    fun groceryLinesCarryQuantityAndTheRuleForMissingItems() {
        val draft = base.copy(
            category = OrderCategory.GROCERY,
            groceryItems = listOf(GroceryItem("milk", "2 kg"), GroceryItem("  ", "1"), GroceryItem("sugar", "")),
            substitution = Substitution.CALL_FIRST,
        )
        assertEquals("milk - 2 kg\nsugar\nmissing: call", composeRequestText(draft, LABELS))
        assertTrue(draft.hasRequest)
        assertFalse(base.copy(category = OrderCategory.GROCERY, groceryItems = listOf(GroceryItem(" ", "2"))).hasRequest)
    }

    @Test
    fun partsPutTheVehicleFirstAndAPhotoAloneIsEnough() {
        val photo = DraftAttachment("p", "/x.jpg", 10, status = UploadStatus.PENDING)
        val onlyPhoto = base.copy(category = OrderCategory.PARTS, vehicle = "bike 150", attachments = listOf(photo))
        assertTrue(onlyPhoto.hasRequest)
        assertEquals("vehicle: bike 150\nthe part in the photo", composeRequestText(onlyPhoto, LABELS))
        assertEquals("vehicle: bike 150\noil filter", composeRequestText(onlyPhoto.copy(requestText = " oil filter "), LABELS))
    }

    @Test
    fun errandsNameThePlaceAndFoodAndOtherSendTheWordsAsTyped() {
        val errand = base.copy(category = OrderCategory.PAPERS, errandKind = ErrandKind.POST, requestText = "send a letter")
        assertEquals("errand: post\nsend a letter", composeRequestText(errand, LABELS))
        assertEquals("2 koshary", composeRequestText(base.copy(category = OrderCategory.FOOD, requestText = " 2 koshary "), LABELS))
        assertEquals("anything", composeRequestText(base.copy(requestText = "anything"), LABELS))
        assertEquals("raw", composeRequestText(base.copy(category = OrderCategory.PAPERS, errandKind = ErrandKind.POST, requestText = "raw"), null))
    }

    @Test
    fun theTextNeverPassesTheServerLimit() {
        val long = base.copy(category = OrderCategory.GROCERY, groceryItems = List(200) { GroceryItem("item $it", "10 kg") })
        assertEquals(1000, composeRequestText(long, LABELS).length)
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class RequestCategoryViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val dir = Files.createTempDirectory("req_cat_test").toFile()
    private val store = FileOrderDraftStore(dir)
    private val api = CapturingApi()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() {
        dir.deleteRecursively()
        Dispatchers.resetMain()
    }

    private fun vm(category: OrderCategory?) = OrderRequestViewModel(
        orderApi = api,
        draftStore = store,
        categoryChosen = true,
        initialCategory = category,
        labels = LABELS,
        ioDispatcher = dispatcher,
    )

    @Test
    fun anEmptyDraftTakesTheTappedCategoryButADraftWithContentGoesOnAsItWas() = runTest(dispatcher) {
        assertEquals(OrderCategory.GROCERY, vm(OrderCategory.GROCERY).uiState.value.draft.category)
        assertEquals(OrderCategory.FOOD, vm(OrderCategory.FOOD).uiState.value.draft.category)

        val food = vm(OrderCategory.FOOD)
        food.onRequestTextChanged("koshary")
        assertEquals(OrderCategory.FOOD, vm(OrderCategory.PARTS).uiState.value.draft.category)
        assertEquals(OrderCategory.FOOD, store.load()?.category)
    }

    @Test
    fun aGroceryListIsSentAsLinesAndTheRestaurantBecomesThePurchasePlace() = runTest(dispatcher) {
        val grocery = vm(OrderCategory.GROCERY)
        advanceUntilIdle()
        assertFalse(grocery.uiState.value.canProceedStep1)
        grocery.onGroceryItemChanged(0, GroceryItem("milk", "2 kg"))
        grocery.onAddGroceryItem()
        grocery.onGroceryItemChanged(1, GroceryItem("tea", ""))
        grocery.onRemoveGroceryItem(5)
        assertTrue(grocery.uiState.value.canProceedStep1)
        grocery.onNextStep()
        grocery.onNextStep()
        grocery.onSubmitOrder()
        advanceUntilIdle()
        assertEquals("milk - 2 kg\ntea\nmissing: nearest", api.sent.single().requestText)
        assertNull(api.sent.single().purchasePlaceText)

        api.sent.clear()
        val food = vm(OrderCategory.FOOD)
        advanceUntilIdle()
        // The restaurant is asked once, on step 2.
        food.onRequestTextChanged("2 medium")
        food.onNextStep()
        food.onSelectAnyNearby(false)
        food.onPurchasePlaceTextChanged("Tahrir koshary")
        assertFalse(food.uiState.value.draft.anyNearbyPlace)
        food.onNextStep()
        food.onSubmitOrder()
        advanceUntilIdle()
        assertEquals("Tahrir koshary", api.sent.single().purchasePlaceText)
        assertEquals("2 medium", api.sent.single().requestText)
        food.onSelectAnyNearby(true)
        assertTrue(food.uiState.value.draft.anyNearbyPlace)
        assertEquals("", food.uiState.value.draft.purchasePlaceText)
    }
}

private class CapturingApi : OrderApi {
    val sent = mutableListOf<CreateOrderRequest>()
    private val address = CustomerAddress("a1", "street", null, GeoPoint(30.5, 31.3), "zone", 2_000)

    override suspend fun getService() = Result.success(ServiceInfo("c1", "town", listOf(PaymentMethod.CASH), 500_000, 18.0))
    override suspend fun listAddresses() = Result.success(listOf(address))
    override suspend fun createOrder(idempotencyKey: String, request: CreateOrderRequest): Result<CreatedOrder> {
        sent += request
        return Result.success(CreatedOrder("o${sent.size}", com.minyadelivery.core.domain.OrderState.SUBMITTED, 1, "z", request.budgetPiastres, 2_000, PaymentMethod.CASH, PaymentState.UNPAID, "e"))
    }
    override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> = no()
    override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> = no()
    override suspend fun createUploadSlot(idempotencyKey: String, contentType: String, sizeBytes: Long): Result<UploadSlot> = no()
    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray, onProgress: (Float) -> Unit): Result<Unit> = no()
    override suspend fun listOrders(): Result<List<OrderSummary>> = no()
    override suspend fun getOrder(orderId: String): Result<OrderDetail> = no()
    override suspend fun sendCommand(orderId: String, idempotencyKey: String, action: OrderAction, expectedVersion: Int, payload: Map<String, String>): Result<OrderCommandResult> = no()

    private fun <T> no(): Result<T> = Result.failure(UnsupportedOperationException())
}
