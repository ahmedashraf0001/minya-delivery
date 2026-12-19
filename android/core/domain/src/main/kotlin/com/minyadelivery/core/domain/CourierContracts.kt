package com.minyadelivery.core.domain

import kotlinx.coroutines.flow.Flow

/** The courier's own actions of docs/ORDER_STATES.md. Refused, failed and unavailable belong to the admin. */
enum class CourierAction(val wireValue: String) {
    ACCEPT_OFFER("accept_offer"),
    DECLINE_OFFER("decline_offer"),
    ARRIVE_AT_SOURCE("arrive_at_source"),
    ENTER_PRICE("enter_price"),

    /** The customer's answer on the price, recorded by the courier after a call (payload by=phone). */
    APPROVE_PRICE("approve_price"),
    REJECT_PRICE("reject_price"),
    MARK_PURCHASED("mark_purchased"),
    START_DELIVERY("start_delivery"),
    ARRIVE_AT_CUSTOMER("arrive_at_customer"),
    MARK_DELIVERED("mark_delivered"),

    /** Something is wrong at this step; the office sees it, the order stays where it is. */
    REPORT_PROBLEM("report_problem"),

    /** The shop is closed or the goods are not there: the courier ends the order (reason in the payload). */
    CLOSE_UNAVAILABLE("close_unavailable"),

    /** The customer's door is somewhere else than the pin: the courier moves it. */
    MOVE_DROP("move_drop"),

    /** The courier chose another listed shop to buy from. */
    SET_PURCHASE_SHOP("set_purchase_shop"),
    ;

    companion object {
        fun fromWire(value: String?): CourierAction? = entries.firstOrNull { it.wireValue == value }
    }
}

/** An order offered to this courier. It has no customer details: those come after acceptance. */
data class CourierOffer(
    val orderId: String,
    val version: Int,
    /** Server time, epoch ms. */
    val expiresAtMs: Long,
    val zoneName: String,
    val addressStreet: String?,
    val requestText: String,
    val purchasePlaceText: String?,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val paymentMethod: PaymentMethod,
    val allowedActions: List<CourierAction>,
    /** Roughly where the request is (the door snapped to a ~150 m grid) until the courier accepts. */
    val roughPoint: GeoPoint? = null,
    /** The place the customer pointed at to buy from, if any. */
    val purchasePoint: GeoPoint? = null,
    val customerFirstName: String? = null,
    /** A short-lived link to the customer's photo, or their Google picture. */
    val customerPhotoUrl: String? = null,
)

/** The order this courier carries, accepted through arrived. */
data class CourierOrder(
    val id: String,
    val state: OrderState,
    val version: Int,
    val customerName: String?,
    val customerPhone: String?,
    val zoneName: String,
    val addressStreet: String,
    val addressLandmark: String?,
    val addressPoint: GeoPoint?,
    val requestText: String,
    val purchasePlaceText: String?,
    val purchasePoint: GeoPoint?,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val quotedPricePiastres: Long?,
    val approvedPricePiastres: Long?,
    val paymentMethod: PaymentMethod,
    val paymentState: PaymentState,
    val amountDuePiastres: Long?,
    val collectedPiastres: Long?,
    val allowedActions: List<CourierAction>,
    val customerPhotoUrl: String? = null,
    /** The customer's cancel fine on this order; the courier collects a due one. */
    val fine: OrderFine? = null,
) {
    /**
     * A price is saved and the customer has not agreed to it yet (owner rule 2026-12-18: every price, within the
     * budget or not). Nothing is bought until they say yes; a new price needs a new yes.
     */
    val waitsForPriceApproval: Boolean
        get() = state == OrderState.PRICE_PENDING &&
            quotedPricePiastres != null &&
            approvedPricePiastres != quotedPricePiastres

    val isOverBudget: Boolean
        get() = (quotedPricePiastres ?: 0L) > budgetPiastres
}

data class CourierCurrent(
    val offer: CourierOffer?,
    val order: CourierOrder?,
    /** Server clock minus phone clock, from the answer's Date header; 0 when unknown. */
    val serverSkewMs: Long = 0,
)

interface CourierApi {
    suspend fun startShift(): Result<Unit>

    suspend fun endShift(): Result<Unit>

    /** Both null: on shift and waiting for an offer. */
    suspend fun current(): Result<CourierCurrent>

    suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        /** Values are Long or Double (sent as JSON numbers) or String. */
        payload: Map<String, Any> = emptyMap(),
    ): Result<OrderCommandResult>

    /** A signed slot for a price or receipt photo of the order being carried. */
    suspend fun createUploadSlot(orderId: String, contentType: String, sizeBytes: Long): Result<UploadSlot>

    suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray): Result<Unit>

    /** Every shop of the courier's town. */
    suspend fun shops(): Result<List<ShopPlace>> = Result.success(emptyList())

    /** Where to buy what the order asks for, best first. */
    suspend fun suggestShops(orderId: String): Result<ShopSuggestions> =
        Result.failure(UnsupportedOperationException("suggestShops"))

    /** The courier standing at a shop puts it on the map. Gives the shop's id. */
    suspend fun addShop(name: String, category: ShopCategory, point: GeoPoint): Result<String> =
        Result.failure(UnsupportedOperationException("addShop"))

    /**
     * Where the courier bought for this order: a listed shop by [shopId], or a new one by [name] at [point].
     * The shop list learns from it. Gives the shop's name.
     */
    suspend fun recordPurchaseShop(orderId: String, shopId: String?, name: String?, point: GeoPoint?): Result<String> =
        Result.failure(UnsupportedOperationException("recordPurchaseShop"))

    /** Fines still due on orders this courier carried (the order itself is over). */
    suspend fun dueFines(): Result<List<DueFine>> = Result.success(emptyList())

    /** The courier collected the due fine of [orderId] from the customer. */
    suspend fun collectFine(orderId: String): Result<Unit> =
        Result.failure(UnsupportedOperationException("collectFine"))

    /** The bytes of a photo link (a customer's face). */
    suspend fun downloadImage(url: String): Result<ByteArray> =
        Result.failure(UnsupportedOperationException("downloadImage"))
}

/** Shop kinds; [wire] is the server's key (app.is_shop_category). */
enum class ShopCategory(val wire: String) {
    BAKERY("bakery"),
    PHARMACY("pharmacy"),
    GROCERY("grocery"),
    PRODUCE("produce"),
    BUTCHER("butcher"),
    POULTRY("poultry"),
    FISH("fish"),
    RESTAURANT("restaurant"),
    SWEETS("sweets"),
    CAFE("cafe"),
    PHONES("phones"),
    HARDWARE("hardware"),
    AUTO_PARTS("auto_parts"),
    STATIONERY("stationery"),
    CLOTHES("clothes"),
    HOME("home"),
    OTHER("other"),
    ;

    companion object {
        fun fromWire(value: String?): ShopCategory? = entries.firstOrNull { it.wire == value }
    }
}

data class ShopPlace(val id: String, val name: String, val category: ShopCategory, val point: GeoPoint)

data class SuggestedShop(
    val shop: ShopPlace,
    /** From the place the courier would buy near; null when the server has no spot for the order. */
    val distanceM: Int?,
    /** Why this shop, in a few Arabic words. */
    val reason: String,
    val rank: Int,
)

data class ShopSuggestions(
    val orderId: String,
    /** True when a language model chose; false for the keyword picks. */
    val byModel: Boolean,
    val needs: List<ShopCategory>,
    val shops: List<SuggestedShop>,
)

/** One position of the phone. [atMs] is the phone's wall clock. */
data class LocationFix(
    val atMs: Long,
    val point: GeoPoint,
    val bearingDeg: Double,
    val speedMs: Double,
    val accuracyM: Double,
)

/** How often the hub wants a position, docs/REALTIME_PROTOCOL.md `cfg`. */
data class SendIntervals(val busyMs: Long = 5_000, val freeMs: Long = 15_000, val idleMs: Long = 60_000)

sealed interface CourierLiveEvent {
    data class Config(val intervals: SendIntervals) : CourierLiveEvent

    /** Something about an order offered or assigned to this courier changed: read it again. */
    data class OrderChanged(val orderId: String, val version: Int) : CourierLiveEvent

    data class Connection(val up: Boolean) : CourierLiveEvent
}

/** The courier's one socket. Positions handed to [send] go out as `loc` frames, buffered while offline. */
interface CourierLive {
    fun connect(busy: () -> Boolean): Flow<CourierLiveEvent>

    fun send(fix: LocationFix)
}

/**
 * Positions not sent yet. Keeps the newest [capacity] (docs/REALTIME_PROTOCOL.md: 20), in time order,
 * and drops any that are not newer than the last one kept.
 */
class PointBuffer(private val capacity: Int = 20) {
    private val points = ArrayDeque<LocationFix>()

    val size: Int get() = points.size

    @Synchronized
    fun add(fix: LocationFix) {
        if (points.isNotEmpty() && fix.atMs <= points.last().atMs) return
        points.addLast(fix)
        while (points.size > capacity) points.removeFirst()
    }

    /** Everything kept, oldest first; the buffer is empty afterwards. */
    @Synchronized
    fun drain(): List<LocationFix> = points.toList().also { points.clear() }

    /** Puts back points that could not be sent, keeping the newest. */
    @Synchronized
    fun restore(unsent: List<LocationFix>) {
        val merged = (unsent + points).distinctBy { it.atMs }.sortedBy { it.atMs }.takeLast(capacity)
        points.clear()
        points.addAll(merged)
    }
}

/** Seconds left on an offer, from the server's expiry and the phone clock corrected by [skewMs]. */
fun offerSecondsLeft(expiresAtMs: Long, phoneNowMs: Long, skewMs: Long): Int =
    ((expiresAtMs - (phoneNowMs + skewMs) + 999) / 1000).toInt().coerceAtLeast(0)
