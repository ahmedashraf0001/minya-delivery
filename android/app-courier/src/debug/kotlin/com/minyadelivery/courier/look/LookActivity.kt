package com.minyadelivery.courier.look

import com.minyadelivery.core.designsystem.theme.ThemeChoice
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.lifecycleScope
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierCurrent
import com.minyadelivery.core.domain.CourierLive
import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderFine
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.tracking.TripLine
import com.minyadelivery.core.domain.tracking.bearingDeg
import com.minyadelivery.core.domain.tracking.movedBy
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.courier.CourierSession
import com.minyadelivery.feature.courier.CourierWorkScreen
import com.minyadelivery.feature.courier.CourierWorkViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch

/**
 * Debug builds only: the courier's work screen against a made-up server that moves on as buttons are pressed,
 * and a ride along real streets, so the app can be run on an emulator and looked at. Started by
 * android/scripts/look.sh with APP=courier:
 *   am start -n com.minyadelivery.courier/.look.LookActivity --es scene offer
 * Scenes: waiting, offer, to_shop (driving card), near_shop (the swipe «وصلت المحل»), at_shop (price pad), price_pending
 * (waiting for the customer), approved (the customer says yes after a few seconds), purchased, to_customer, arrived
 * (collect), offline (every call fails: the strip and queued steps), fine (the customer refused the price and owes a fine).
 */
class LookActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("scene") ?: "offer"
        val speed = intent.getIntExtra("speed", 3).coerceIn(1, 20)
        val town = BundledTown(this)
        val server = FakeServer(scene)
        val session = CourierSession(NoSocket, lifecycleScope)
        lifecycleScope.launch { ride(town, session, server, speed) }
        setContent {
            MinyaTheme(choice = if (intent.getStringExtra("theme") == "dark") ThemeChoice.DARK else ThemeChoice.LIGHT) {
                val vm = remember {
                    CourierWorkViewModel(server, session, town::streets, steadyClockMs = SystemClock::elapsedRealtime, pollMs = 3_000)
                }
                CourierWorkScreen(vm, town, adminPhone = "+201000000000", offShift = { starting, _, onStart ->
                    Box(Modifier.fillMaxSize()) { PrimaryButton("ابدأ الوردية", onStart, loading = starting) }
                })
                LaunchedEffect(vm) { vm.startShift() }
            }
        }
    }

    /** Positions every 2 s along the streets to the next stop, like the phone's GPS. */
    private suspend fun ride(town: BundledTown, session: CourierSession, server: FakeServer, speed: Int) {
        val router = town.streets()
        var at = server.courierStart
        while (true) {
            val stop = server.nextStop()
            val path = stop?.let { router.route(at, it)?.path }
            if (path == null || path.size < 2) {
                session.onFix(fixAt(at, 0.0))
                delay(STEP_MS)
                continue
            }
            val line = TripLine(path)
            var along = 0.0
            var previous = line.pointAt(0.0)
            while (along < line.lengthM && server.nextStop() == stop) {
                val point = line.pointAt(along)
                session.onFix(fixAt(point, bearingDeg(previous, point)))
                previous = point
                at = point
                along += SPEED_MS * speed * STEP_MS / 1000.0
                delay(STEP_MS)
            }
            if (server.nextStop() == stop) {
                at = stop
                while (server.nextStop() == stop) {
                    session.onFix(fixAt(at, 0.0))
                    delay(STEP_MS)
                }
            }
        }
    }

    private fun fixAt(point: GeoPoint, bearing: Double) =
        LocationFix(System.currentTimeMillis(), point, bearing, SPEED_MS, 5.0)

    private object NoSocket : CourierLive {
        override fun connect(busy: () -> Boolean): Flow<CourierLiveEvent> = flowOf(CourierLiveEvent.Connection(up = false))
        override fun send(fix: LocationFix) = Unit
    }

    private companion object {
        const val SPEED_MS = 5.0
        const val STEP_MS = 2_000L
    }
}

/**
 * A server with one order that follows docs/ORDER_STATES.md for the courier's own actions.
 * Debug scene data: the Arabic text inside is made-up order content for the look scenes, not app strings.
 */
private class FakeServer(scene: String) : CourierApi {
    private val center = GeoPoint(30.5146, 31.3480)
    private val shop = center.movedBy(-400.0, 300.0)
    private val customer = center.movedBy(500.0, -350.0)
    val courierStart: GeoPoint = if (scene == "near_shop") shop.movedBy(-40.0, 10.0) else shop.movedBy(-700.0, 200.0)
    private val offline = scene == "offline"
    private val approvesAtMs = if (scene == "approved") System.currentTimeMillis() + 7_000 else Long.MAX_VALUE

    @Volatile private var offered = scene == "offer"
    @Volatile private var offerEndsAt = System.currentTimeMillis() + 45_000
    @Volatile private var version = 5
    @Volatile private var quoted: Long? = null
    @Volatile private var approved: Long? = null
    @Volatile private var fine: OrderFine? = null
    @Volatile private var state: OrderState? = when (scene) {
        "waiting", "offer" -> null
        "to_shop", "near_shop", "offline" -> OrderState.ACCEPTED
        "at_shop" -> OrderState.AT_SOURCE
        "price_pending" -> OrderState.PRICE_PENDING.also { quoted = 19_000 }
        "approved" -> OrderState.PRICE_PENDING.also { quoted = 19_000 }
        "purchased" -> OrderState.PURCHASED.also { quoted = 11_000 }
        "to_customer" -> OrderState.ON_THE_WAY.also { quoted = 11_000 }
        "arrived" -> OrderState.ARRIVED.also { quoted = 11_000 }
        "fine" -> OrderState.CANCELLED.also { quoted = 19_000; fine = OrderFine(2_000, FineStatus.DUE) }
        else -> null
    }

    fun nextStop(): GeoPoint? = when (state) {
        OrderState.ACCEPTED, OrderState.AT_SOURCE, OrderState.PRICE_PENDING -> shop
        OrderState.PURCHASED, OrderState.ON_THE_WAY, OrderState.ARRIVED -> customer
        else -> null
    }

    private fun allowed(): List<CourierAction> = when (state) {
        OrderState.ACCEPTED -> listOf(CourierAction.ARRIVE_AT_SOURCE)
        OrderState.AT_SOURCE -> listOf(CourierAction.ENTER_PRICE)
        OrderState.PRICE_PENDING ->
            if (approved == quoted) {
                listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED)
            } else {
                listOf(CourierAction.ENTER_PRICE, CourierAction.APPROVE_PRICE, CourierAction.REJECT_PRICE)
            }
        OrderState.PURCHASED -> listOf(CourierAction.START_DELIVERY)
        OrderState.ON_THE_WAY -> listOf(CourierAction.ARRIVE_AT_CUSTOMER)
        OrderState.ARRIVED -> listOf(CourierAction.MARK_DELIVERED)
        else -> emptyList()
    }

    override suspend fun collectFine(orderId: String): Result<Unit> {
        delay(400)
        fine = null
        state = null
        return Result.success(Unit)
    }

    override suspend fun startShift() = Result.success(Unit)
    override suspend fun endShift() = Result.success(Unit)

    override suspend fun current(): Result<CourierCurrent> {
        delay(150)
        if (offline) return Result.failure(ApiError.Offline)
        if (System.currentTimeMillis() >= approvesAtMs) approved = quoted
        val offer = if (offered && System.currentTimeMillis() < offerEndsAt) {
            CourierOffer(
                orderId = "look", version = version, expiresAtMs = offerEndsAt, zoneName = "وسط البلد",
                addressStreet = "شارع سعد زغلول", requestText = "فلتر زيت موتور + بوجيهين",
                purchasePlaceText = "محل قطع غيار الترعة", budgetPiastres = BUDGET, deliveryFeePiastres = 2_000,
                paymentMethod = PaymentMethod.CASH, allowedActions = listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER),
            )
        } else {
            null
        }
        val s = state
        val order = s?.let {
            val price = approved ?: quoted
            CourierOrder(
                id = "look", state = it, version = version, customerName = "سلمى", customerPhone = "+201000000011",
                zoneName = "وسط البلد", addressStreet = "شارع سعد زغلول", addressLandmark = "جنب الصيدلية",
                addressPoint = customer, requestText = "فلتر زيت موتور + بوجيهين", purchasePlaceText = "محل قطع غيار الترعة",
                purchasePoint = shop, budgetPiastres = BUDGET, deliveryFeePiastres = 2_000, quotedPricePiastres = quoted,
                approvedPricePiastres = approved, paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID,
                amountDuePiastres = if (it.ordinal >= OrderState.PURCHASED.ordinal) (price ?: 0) + 2_000 else null,
                collectedPiastres = null, allowedActions = allowed(), fine = fine,
            )
        }
        return Result.success(CourierCurrent(offer, order))
    }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        payload: Map<String, Any>,
    ): Result<OrderCommandResult> {
        delay(400)
        if (offline) return Result.failure(ApiError.Offline)
        when (action) {
            CourierAction.ACCEPT_OFFER -> { offered = false; state = OrderState.ACCEPTED }
            CourierAction.DECLINE_OFFER -> offered = false
            CourierAction.ARRIVE_AT_SOURCE -> state = OrderState.AT_SOURCE
            CourierAction.ENTER_PRICE -> {
                quoted = payload["quoted_price_piastres"] as Long
                approved = null
                state = OrderState.PRICE_PENDING
            }
            CourierAction.MARK_PURCHASED -> state = OrderState.PURCHASED
            CourierAction.START_DELIVERY -> state = OrderState.ON_THE_WAY
            CourierAction.ARRIVE_AT_CUSTOMER -> state = OrderState.ARRIVED
            CourierAction.MARK_DELIVERED -> state = null
            CourierAction.APPROVE_PRICE -> approved = quoted
            CourierAction.REJECT_PRICE -> { state = OrderState.CANCELLED; fine = OrderFine(2_000, FineStatus.DUE) }
            CourierAction.CLOSE_UNAVAILABLE -> state = null
            CourierAction.REPORT_PROBLEM, CourierAction.MOVE_DROP, CourierAction.SET_PURCHASE_SHOP -> Unit
        }
        version += 1
        return Result.success(
            OrderCommandResult("look", state ?: OrderState.DELIVERED, version, BUDGET, 2_000, quoted, approved, false, null, null, "e$version"),
        )
    }

    override suspend fun createUploadSlot(orderId: String, contentType: String, sizeBytes: Long) =
        Result.success(UploadSlot(orderId, "orders/look/receipt.jpg", "https://upload.invalid", "2099-01-01T00:00:00Z"))

    override suspend fun shops() = Result.success(
        listOf(
            ShopPlace("s1", "محل قطع غيار الترعة", ShopCategory.AUTO_PARTS, shop),
            ShopPlace("s2", "فرن الأمل", ShopCategory.BAKERY, center.movedBy(-150.0, 120.0)),
            ShopPlace("s3", "صيدلية الشفاء", ShopCategory.PHARMACY, center.movedBy(120.0, -60.0)),
            ShopPlace("s4", "بقالة النور", ShopCategory.GROCERY, center.movedBy(250.0, 200.0)),
        ),
    )

    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray) = Result.success(Unit)

    private companion object {
        const val BUDGET = 15_000L
    }
}
