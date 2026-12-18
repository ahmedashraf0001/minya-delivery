package com.minyadelivery.customer.look

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.minyadelivery.core.designsystem.components.FullScreenLoader
import com.minyadelivery.core.designsystem.components.MessageScreen
import com.minyadelivery.core.designsystem.components.SplashIntro
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.theme.ThemeChoice
import com.minyadelivery.customer.CustomerOnboarding
import com.minyadelivery.feature.order.AccountScreen
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.remember
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderFine
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.REASON_NO_COURIER
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.LiveEvent
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.domain.tracking.TripLine
import com.minyadelivery.core.domain.tracking.bearingDeg
import com.minyadelivery.core.domain.tracking.movedBy
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.order.OrderDetailScreen
import com.minyadelivery.feature.order.OrderDetailViewModel
import com.minyadelivery.feature.order.OrderTrackingViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/**
 * Debug builds only: shows the order screen with a made-up ride on the real town map, with no server,
 * so the app can be run on an emulator and looked at. Started by android/scripts/look.sh:
 *   am start -n com.minyadelivery.customer/.look.LookActivity --es scene ride --ei speed 3
 * Scenes: ride (accepted to the door), to_shop, to_customer, lost, arrived, delivered, review, clarify, finding, price,
 * price_fee (refusing costs the trip fee), no_courier, fine (cancelled with a fine due).
 */
class LookActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("scene") ?: "ride"
        val speed = intent.getIntExtra("speed", 3).coerceIn(1, 20)
        val town = BundledTown(this)
        val ride = FakeRide(scene, speed, town)
        val theme = when (intent.getStringExtra("theme")) {
            "dark" -> ThemeChoice.DARK
            "light" -> ThemeChoice.LIGHT
            else -> ThemeChoice.SYSTEM
        }
        setContent {
            MinyaTheme(choice = theme) {
                when (scene) {
                    "splash" -> {
                        var key by remember { mutableIntStateOf(0) }
                        Box(Modifier.fillMaxSize().background(MinyaTheme.colors.bg)) {
                            // Over home, as on a returning user's phone: the yellow shrinks into home's field.
                            LookHome("home")
                            androidx.compose.runtime.key(key) {
                                SplashIntro("مشوار", "منيا القمح", onFinished = { key++ })
                            }
                        }
                        return@MinyaTheme
                    }
                    "intro" -> { CustomerOnboarding(onDone = {}); return@MinyaTheme }
                    "loader" -> { FullScreenLoader("بنجيب طلباتك…", Modifier.fillMaxSize().background(MinyaTheme.colors.bg)); return@MinyaTheme }
                    "signin", "signin_error", "phone", "whatsapp", "confirmed", "notify", "location_why" -> {
                        LookSetup(scene)
                        return@MinyaTheme
                    }
                    "closed", "offline" -> {
                        val (spot, title, body) = when (scene) {
                            "closed" -> Triple(Spot.MOON, "مقفولين دلوقتي", "بنشتغل من 9 الصبح لـ 12 بالليل. نرجع بكرة الساعة 9.")
                            else -> Triple(Spot.WIFI, "مفيش إنترنت", "طلبك متسجل على الموبايل، وهيتبعت لوحده أول ما النت يرجع.")
                        }
                        MessageScreen(spot, title, body, "جرّب تاني", {}, secondary = "مش دلوقتي")
                        return@MinyaTheme
                    }
                    "update" -> {
                        MessageScreen(Spot.UPDATE, "فيه نسخة جديدة", "النسخة اللي عندك مبقتش تشتغل. حدّثها من المتجر وكمّل.", "حدّث التطبيق", {})
                        return@MinyaTheme
                    }
                    "account" -> {
                        var choice by remember { mutableStateOf(theme) }
                        AccountScreen("010 0000 0011", choice, { choice = it }, "+201000000000", false, {}, {}, onDeleteAccount = { Result.success(Unit) })
                        return@MinyaTheme
                    }
                    "home", "home_live", "home_review", "home_fine" -> { LookHome(scene); return@MinyaTheme }
                    "req1", "req2", "req2_shop", "req3", "sent", "cat_food", "cat_grocery", "cat_parts", "cat_papers" -> { LookRequest(scene); return@MinyaTheme }
                }
                val detail = remember { OrderDetailViewModel(ORDER_ID, ride.api) }
                val tracking = remember {
                    OrderTrackingViewModel(ORDER_ID, ride.live, { SPEED_KMH }, town::streets, SystemClock::elapsedRealtime)
                }
                OrderDetailScreen(detail, tracking, town, onBack = ::finish, onOrderAgain = {})
            }
        }
    }

    companion object {
        const val ORDER_ID = "look"
        const val SPEED_KMH = 18.0
    }
}

/** A ride along real streets, sent as the server would: a sample every 2 s, and a hint when the order changes. */
private class FakeRide(private val scene: String, private val speed: Int, private val town: BundledTown) {
    private val center = GeoPoint(30.5146, 31.3480)
    private val shop = center.movedBy(-400.0, 300.0)
    private val customer = center.movedBy(500.0, -350.0)
    private val courierStart = shop.movedBy(-700.0, 200.0)

    @Volatile private var state: OrderState = when (scene) {
        "to_shop", "ride" -> OrderState.ACCEPTED
        "to_customer", "lost" -> OrderState.ON_THE_WAY
        "arrived" -> OrderState.ARRIVED
        "delivered" -> OrderState.DELIVERED
        "review" -> OrderState.SUBMITTED
        "clarify" -> OrderState.IN_REVIEW
        "finding" -> OrderState.APPROVED
        "price", "price_fee" -> OrderState.PRICE_PENDING
        "no_courier" -> OrderState.UNAVAILABLE
        "fine" -> OrderState.CANCELLED
        else -> OrderState.ACCEPTED
    }
    @Volatile private var version = 1
    private val startedMs = System.currentTimeMillis()

    val live = OrderLive { _ -> flow { replay() } }

    private suspend fun kotlinx.coroutines.flow.FlowCollector<LiveEvent>.replay() {
        emit(LiveEvent.Connection(up = true))
        val router = town.streets()
        when (scene) {
            "review", "clarify", "finding", "price", "price_fee", "no_courier", "fine" -> Unit // nothing moves
            "arrived", "delivered" -> emit(LiveEvent.Positions(listOf(sampleAt(customer, 0.0))))
            "to_shop" -> drive(router.route(courierStart, shop)?.path ?: return)
            "to_customer" -> drive(router.route(shop, customer)?.path ?: return)
            "lost" -> {
                val path = router.route(shop, customer)?.path ?: return
                drive(path, stopAfter = 0.35)
                emit(LiveEvent.CourierLost)
            }
            else -> {
                drive(router.route(courierStart, shop)?.path ?: return)
                change(OrderState.AT_SOURCE)
                delay(2_000)
                change(OrderState.PURCHASED)
                delay(1_000)
                change(OrderState.ON_THE_WAY)
                drive(router.route(shop, customer)?.path ?: return)
                change(OrderState.ARRIVED)
            }
        }
        while (true) delay(60_000)
    }

    private suspend fun kotlinx.coroutines.flow.FlowCollector<LiveEvent>.change(to: OrderState) {
        state = to
        version += 1
        emit(LiveEvent.OrderChanged(version))
    }

    private suspend fun kotlinx.coroutines.flow.FlowCollector<LiveEvent>.drive(path: List<GeoPoint>, stopAfter: Double = 1.0) {
        val line = TripLine(path)
        val stepM = SPEED_MS * speed * SAMPLE_EVERY_MS / 1000.0
        var along = 0.0
        val end = line.lengthM * stopAfter
        var previous = line.pointAt(0.0)
        while (along <= end) {
            val point = line.pointAt(along)
            emit(LiveEvent.Positions(listOf(sampleAt(point, bearingDeg(previous, point)))))
            previous = point
            along += stepM
            delay(SAMPLE_EVERY_MS)
        }
    }

    private fun sampleAt(point: GeoPoint, heading: Double) =
        CourierSample(atMs = System.currentTimeMillis(), point = point, headingDeg = heading)

    private fun order() = OrderDetail(
        id = LookActivity.ORDER_ID,
        cityId = "qamh",
        state = state,
        version = version,
        addressId = "a",
        zoneName = "وسط البلد",
        addressStreet = "شارع سعد زغلول",
        addressLandmark = "جنب الصيدلية",
        addressPoint = customer,
        requestText = "٢ كيلو طماطم وعيش بلدي",
        purchasePlaceText = "سوق الخضار",
        purchasePoint = shop,
        budgetPiastres = 15_000,
        deliveryFeePiastres = 2_500,
        quotedPricePiastres = if (scene == "price" || scene == "price_fee" || scene == "fine") 19_000 else 12_000,
        approvedPricePiastres = if (state.ordinal >= OrderState.PURCHASED.ordinal) 12_000 else null,
        paymentMethod = PaymentMethod.CASH,
        paymentState = if (state == OrderState.DELIVERED) PaymentState.CONFIRMED else PaymentState.UNPAID,
        needsClarification = scene == "clarify",
        question = if (scene == "clarify") "العيش بلدي ولا فينو؟ وكام رغيف بالظبط؟" else null,
        answer = null,
        amountDuePiastres = if (state.ordinal >= OrderState.PURCHASED.ordinal) 14_500 else null,
        collectedPiastres = if (state == OrderState.DELIVERED) 14_500 else null,
        courierName = if (state.ordinal < OrderState.ACCEPTED.ordinal) null else "كريم",
        courierPhone = "+201000000000",
        allowedActions = when (scene) {
            "review", "finding" -> listOf(OrderAction.CANCEL)
            "clarify" -> listOf(OrderAction.ANSWER_CLARIFICATION, OrderAction.CANCEL)
            "price", "price_fee" -> listOf(OrderAction.APPROVE_PRICE, OrderAction.REJECT_PRICE, OrderAction.CANCEL)
            else -> emptyList()
        },
        photos = emptyList(),
        createdAt = java.time.Instant.ofEpochMilli(startedMs - 200_000L).toString(),
        updatedAt = "2026-12-11T10:00:00Z",
        cancelCostsFee = scene == "price_fee",
        fine = if (scene == "fine") OrderFine(2_500, FineStatus.DUE) else null,
        reason = if (scene == "no_courier") REASON_NO_COURIER else null,
    )

    val api = object : OrderApi {
        override suspend fun getService() =
            Result.success(ServiceInfo("qamh", "القمح", listOf(PaymentMethod.CASH), 500_000, LookActivity.SPEED_KMH))
        override suspend fun getOrder(orderId: String) = Result.success(order())
        override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> = none()
        override suspend fun listAddresses(): Result<List<CustomerAddress>> = Result.success(emptyList())
        override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> = none()
        override suspend fun createUploadSlot(idempotencyKey: String, contentType: String, sizeBytes: Long): Result<UploadSlot> = none()
        override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray, onProgress: (Float) -> Unit): Result<Unit> = none()
        override suspend fun createOrder(idempotencyKey: String, request: CreateOrderRequest): Result<CreatedOrder> = none()
        override suspend fun listOrders(): Result<List<OrderSummary>> = Result.success(emptyList())
        override suspend fun sendCommand(
            orderId: String,
            idempotencyKey: String,
            action: OrderAction,
            expectedVersion: Int,
            payload: Map<String, String>,
        ): Result<OrderCommandResult> = none()
        override suspend fun rateOrder(orderId: String, rating: com.minyadelivery.core.domain.OrderRating): Result<Unit> = Result.success(Unit)
    }

    private fun <T> none(): Result<T> = Result.failure(UnsupportedOperationException("look screen has no server"))

    companion object {
        const val SPEED_MS = 5.0
        const val SAMPLE_EVERY_MS = 2_000L
    }
}
