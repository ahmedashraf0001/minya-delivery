package com.minyadelivery.core.domain

import java.util.Locale

data class GeoPoint(
    val lat: Double,
    val lng: Double,
)

enum class PaymentMethod(val wireValue: String) {
    CASH("cash"),
    VODAFONE_CASH("vodafone_cash"),
    INSTAPAY("instapay"),
    ;

    companion object {
        fun fromWire(value: String?): PaymentMethod? =
            entries.firstOrNull { it.wireValue == value }
    }
}

enum class PaymentState(val wireValue: String) {
    UNPAID("unpaid"),
    AWAITING_CONFIRMATION("awaiting_confirmation"),
    CONFIRMED("confirmed"),
    REJECTED("rejected"),
    EXPIRED("expired"),
    PARTIALLY_REFUNDED("partially_refunded"),
    REFUNDED("refunded"),
    ;

    val hasMoneyMoved: Boolean
        get() = this == AWAITING_CONFIRMATION || this == CONFIRMED || this == PARTIALLY_REFUNDED

    companion object {
        fun fromWire(value: String?): PaymentState? =
            entries.firstOrNull { it.wireValue == value }
    }
}

enum class OrderState(val wireValue: String) {
    SUBMITTED("submitted"),
    IN_REVIEW("in_review"),
    APPROVED("approved"),
    OFFERED("offered"),
    ACCEPTED("accepted"),
    AT_SOURCE("at_source"),
    PRICE_PENDING("price_pending"),
    PURCHASED("purchased"),
    ON_THE_WAY("on_the_way"),
    ARRIVED("arrived"),
    DELIVERED("delivered"),
    CANCELLED("cancelled"),
    UNAVAILABLE("unavailable"),
    REFUSED("refused"),
    FAILED("failed"),

    /** The server knows a state this version of the app does not. Shown neutrally, without actions. */
    UPDATING(""),
    ;

    val isTerminal: Boolean
        get() = this == DELIVERED ||
            this == CANCELLED ||
            this == UNAVAILABLE ||
            this == REFUSED ||
            this == FAILED

    val isRunning: Boolean
        get() = !isTerminal

    companion object {
        fun fromWire(value: String): OrderState =
            entries.firstOrNull { it != UPDATING && it.wireValue == value } ?: UPDATING
    }
}

enum class OrderAction(val wireValue: String) {
    ANSWER_CLARIFICATION("answer_clarification"),
    APPROVE_PRICE("approve_price"),
    REJECT_PRICE("reject_price"),
    CANCEL("cancel"),
    ;

    companion object {
        fun fromWire(value: String?): OrderAction? =
            entries.firstOrNull { it.wireValue == value }
    }
}

enum class FineStatus(val wireValue: String) {
    DUE("due"),
    PAID("paid"),
    FORGIVEN("forgiven"),
    ;

    companion object {
        fun fromWire(value: String?): FineStatus? = entries.firstOrNull { it.wireValue == value }
    }
}

/** A cancel fine (docs/AUTO_DISPATCH.md): the order's delivery fee, owed after too many paid cancels in a day. */
data class OrderFine(val amountPiastres: Long, val status: FineStatus) {
    val isDue: Boolean get() = status == FineStatus.DUE
}

/** One fine the customer still owes, from GET /v1/me/fines. */
data class DueFine(val orderId: String, val amountPiastres: Long, val createdAt: String)

/** Why the server ended an order as unavailable when no courier took it. */
const val REASON_NO_COURIER = "no_courier"
const val REASON_PRICE_REFUSED = "price_refused"

data class ServiceInfo(
    val cityId: String,
    val cityName: String,
    val paymentMethods: List<PaymentMethod>,
    val maxBudgetPiastres: Long,
    val courierSpeedKmh: Double,
)

sealed interface ServiceAreaCheck {
    data class Inside(
        val zoneName: String,
        val deliveryFeePiastres: Long,
    ) : ServiceAreaCheck

    data object Outside : ServiceAreaCheck
}

data class CustomerAddress(
    val id: String,
    val street: String,
    val landmark: String?,
    val point: GeoPoint,
    val zoneName: String?,
    val deliveryFeePiastres: Long?,
) {
    val isInsideServiceArea: Boolean
        get() = zoneName != null && deliveryFeePiastres != null
}

data class CreateAddressRequest(
    val cityId: String,
    val point: GeoPoint,
    val street: String,
    val landmark: String? = null,
)

data class CreatedAddress(
    val id: String,
    val cityId: String,
    val customerId: String,
    val street: String,
    val landmark: String?,
    val createdAt: String,
)

data class UploadSlot(
    val orderId: String,
    val path: String,
    val uploadUrl: String,
    val expiresAt: String,
)

data class OrderPhoto(
    val url: String,
    val expiresAt: String,
)

data class CreateOrderRequest(
    val cityId: String,
    val addressId: String,
    val requestText: String,
    val budgetPiastres: Long,
    val paymentMethod: PaymentMethod,
    val purchasePlaceText: String? = null,
    val purchasePoint: GeoPoint? = null,
    val attachmentPaths: List<String> = emptyList(),
)

data class CreatedOrder(
    val id: String,
    val state: OrderState,
    val version: Int,
    val zoneId: String,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val paymentMethod: PaymentMethod,
    val paymentState: PaymentState,
    val eventId: String,
)

data class OrderSummary(
    val id: String,
    val cityId: String,
    val state: OrderState,
    val version: Int,
    val addressId: String,
    val zoneName: String,
    val addressStreet: String,
    val addressLandmark: String?,
    val requestText: String,
    val purchasePlaceText: String?,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val quotedPricePiastres: Long?,
    val approvedPricePiastres: Long?,
    val paymentMethod: PaymentMethod,
    val paymentState: PaymentState,
    val needsClarification: Boolean,
    val question: String?,
    val answer: String?,
    val amountDuePiastres: Long?,
    val collectedPiastres: Long?,
    val courierName: String?,
    val courierPhone: String?,
    val allowedActions: List<OrderAction>,
    val createdAt: String,
    val updatedAt: String,
) {
    val displayTotalPiastres: Long
        get() = collectedPiastres
            ?: amountDuePiastres
            ?: ((approvedPricePiastres ?: quotedPricePiastres ?: budgetPiastres) + deliveryFeePiastres)
}

data class OrderDetail(
    val id: String,
    val cityId: String,
    val state: OrderState,
    val version: Int,
    val addressId: String,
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
    val needsClarification: Boolean,
    val question: String?,
    val answer: String?,
    val amountDuePiastres: Long?,
    val collectedPiastres: Long?,
    val courierName: String?,
    val courierPhone: String?,
    val allowedActions: List<OrderAction>,
    val photos: List<OrderPhoto>,
    val createdAt: String,
    val updatedAt: String,
    /** True when a cancel or a refused price now would make a fine. */
    val cancelCostsFee: Boolean = false,
    val fine: OrderFine? = null,
    /** Why the order ended, when the server says (e.g. [REASON_NO_COURIER]). */
    val reason: String? = null,
) {
    val displayTotalPiastres: Long
        get() = collectedPiastres
            ?: amountDuePiastres
            ?: ((approvedPricePiastres ?: quotedPricePiastres ?: budgetPiastres) + deliveryFeePiastres)
}

data class OrderCommandResult(
    val id: String,
    val state: OrderState,
    val version: Int,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val quotedPricePiastres: Long?,
    val approvedPricePiastres: Long?,
    val needsClarification: Boolean,
    val amountDuePiastres: Long?,
    val collectedPiastres: Long?,
    val eventId: String,
)

enum class UploadStatus {
    PENDING,
    UPLOADING,
    UPLOADED,
    FAILED,
}

data class DraftAttachment(
    val localId: String,
    val localFilePath: String,
    val sizeBytes: Long,
    val remotePath: String? = null,
    val status: UploadStatus = UploadStatus.PENDING,
    val progress: Float = 0f,
)

/** What kind of thing is ordered; it shapes step 1 (design/v7). Not sent to the server yet: its parts go into the request text. */
enum class OrderCategory(val wireValue: String) {
    FOOD("food"),
    GROCERY("grocery"),
    PARTS("parts"),
    PAPERS("papers"),
    ;

    companion object {
        fun fromWire(value: String?): OrderCategory? = entries.firstOrNull { it.wireValue == value }
    }
}

/** Grocery: what the courier does when an item is not there. */
enum class Substitution(val wireValue: String) {
    NEAREST("nearest"),
    CALL_FIRST("call_first"),
    ;

    companion object {
        fun fromWire(value: String?): Substitution = entries.firstOrNull { it.wireValue == value } ?: NEAREST
    }
}

/** Papers and errands: where the errand goes. */
enum class ErrandKind(val wireValue: String) {
    PRINT("print"),
    POST("post"),
    SHIPPING("shipping"),
    OTHER("other"),
    ;

    companion object {
        fun fromWire(value: String?): ErrandKind? = entries.firstOrNull { it.wireValue == value }
    }
}

/** One grocery line: the item and how much. */
data class GroceryItem(val name: String = "", val quantity: String = "")

data class OrderDraft(
    val idempotencyKey: String,
    val category: OrderCategory? = null,
    val groceryItems: List<GroceryItem> = emptyList(),
    val substitution: Substitution = Substitution.NEAREST,
    /** Parts: the car or motorcycle. */
    val vehicle: String = "",
    val errandKind: ErrandKind? = null,
    val step: Int = 1,
    val requestText: String = "",
    /** A new request starts on "any place nearby" (design/v6 req-2). */
    val anyNearbyPlace: Boolean = true,
    val purchasePlaceText: String = "",
    val purchasePoint: GeoPoint? = null,
    /** Zero until the customer gives a budget. */
    val budgetPiastres: Long = 0L,
    val paymentMethod: PaymentMethod = PaymentMethod.CASH,
    val selectedAddressId: String? = null,
    val attachments: List<DraftAttachment> = emptyList(),
    /** Every body already sent under [idempotencyKey] whose answer never arrived, oldest first. */
    val sentRequests: List<CreateOrderRequest> = emptyList(),
) {
    val hasContent: Boolean
        get() = requestText.isNotBlank() || purchasePlaceText.isNotBlank() || attachments.isNotEmpty() ||
            groceryItems.any { it.name.isNotBlank() } || vehicle.isNotBlank()

    /** Enough said in step 1 to go on: a grocery line, a part's photo, or words. */
    val hasRequest: Boolean
        get() = when (category) {
            OrderCategory.GROCERY -> groceryItems.any { it.name.isNotBlank() }
            OrderCategory.PARTS -> requestText.isNotBlank() || attachments.isNotEmpty()
            else -> requestText.isNotBlank()
        }
}

/** Folders that hold a customer's photos until the order is sent. */
object DraftPhotoFolders {
    const val IN_FILES_DIR = "order_draft_photos"
    const val IN_CACHE_DIR = "camera"
}

/** What one user leaves on the phone. The session owner clears it whenever a session ends. */
fun interface UserLocalData {
    fun clearAll()
}

interface OrderDraftStore {
    fun load(): OrderDraft?

    /** Makes [draft] the current draft, whatever was there before. */
    fun save(draft: OrderDraft)

    /**
     * Puts [draft] (or nothing) in place of the draft with [idempotencyKey], only while that one is still the
     * current one, so a late writer can neither bring back an old draft nor remove a newer one.
     */
    fun replace(idempotencyKey: String, draft: OrderDraft?): Boolean

    fun update(draft: OrderDraft): Boolean = replace(draft.idempotencyKey, draft)

    /** Returns once everything saved so far is on disk. */
    fun flush()

    fun loadSelectedAddressId(): String?
    fun saveSelectedAddressId(addressId: String?)

    /**
     * This store for the user signed in now. Once their data was cleared it reads nothing and writes nothing,
     * so work of theirs that is still running cannot leave traces for the next user.
     */
    fun forSession(): OrderDraftStore
}

interface OrderApi {
    suspend fun getService(): Result<ServiceInfo>

    suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck>

    suspend fun listAddresses(): Result<List<CustomerAddress>>

    suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress>

    suspend fun createUploadSlot(
        idempotencyKey: String,
        contentType: String,
        sizeBytes: Long,
    ): Result<UploadSlot>

    suspend fun uploadPhotoBytes(
        uploadUrl: String,
        contentType: String,
        bytes: ByteArray,
        onProgress: (Float) -> Unit = {},
    ): Result<Unit>

    suspend fun createOrder(
        idempotencyKey: String,
        request: CreateOrderRequest,
    ): Result<CreatedOrder>

    suspend fun listOrders(): Result<List<OrderSummary>>

    suspend fun getOrder(orderId: String): Result<OrderDetail>

    suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: OrderAction,
        expectedVersion: Int,
        payload: Map<String, String> = emptyMap(),
    ): Result<OrderCommandResult>
    /** Once per delivered order. Fakes that do not rate keep the default. */
    suspend fun rateOrder(orderId: String, rating: OrderRating): Result<Unit> = Result.failure(UnsupportedOperationException())

    /** Fines the customer still owes. Fakes keep the empty default. */
    suspend fun myFines(): Result<List<DueFine>> = Result.success(emptyList())

    /** The customer's own rating, or null. */
    suspend fun getRating(orderId: String): Result<OrderRating?> = Result.success(null)

    /** Deletes the signed-in customer's account (refused while an order is open). */
    suspend fun deleteAccount(): Result<Unit> = Result.failure(UnsupportedOperationException())

    /** The notifications inbox, newest first. Fakes keep the empty default. */
    suspend fun listNotifications(): Result<NotificationsPage> = Result.success(NotificationsPage(0, emptyList()))

    /** Marks every notification read. */
    suspend fun readNotifications(): Result<Unit> = Result.success(Unit)

    /** The customer's own photo, as couriers see it. */
    suspend fun myPhoto(): Result<ProfilePhoto> = Result.success(ProfilePhoto(null, PhotoSource.NONE))

    /** Uploads a prepared JPEG (a square, at most 1 MB) and makes it the profile photo. */
    suspend fun setMyPhoto(jpeg: ByteArray): Result<ProfilePhoto> = Result.failure(UnsupportedOperationException("setMyPhoto"))

    /** No photo at all: the uploaded one goes, and the Google picture is not shown either. */
    suspend fun removeMyPhoto(): Result<Unit> = Result.failure(UnsupportedOperationException("removeMyPhoto"))

    /** A small image from a signed or Google link. */
    suspend fun downloadImage(url: String): Result<ByteArray> = Result.failure(UnsupportedOperationException("downloadImage"))
}

/** Where the photo couriers see comes from: the customer's upload, their Google account, or nowhere. */
enum class PhotoSource { UPLOADED, GOOGLE, NONE }

data class ProfilePhoto(val url: String?, val source: PhotoSource)

/** One line of the notifications list: what happened to which order, and when. */
data class AppNotification(
    val id: String,
    val orderId: String?,
    val title: String,
    val body: String,
    val createdAtEpochMs: Long,
    val read: Boolean,
)

data class NotificationsPage(val unread: Int, val items: List<AppNotification>)

object MoneyFormatter {
    const val BUDGET_STEP_PIASTRES: Long = 500L
    const val MAX_REQUEST_TEXT_LENGTH: Int = 1000
    const val MAX_PLACE_TEXT_LENGTH: Int = 300
    const val MAX_ADDRESS_FIELD_LENGTH: Int = 300
    const val MAX_ANSWER_LENGTH: Int = 500
    const val MAX_ATTACHMENTS: Int = 3
    const val MAX_PHOTO_BYTES: Long = 2L * 1024L * 1024L

    fun formatEgp(piastres: Long): String {
        val abs = kotlin.math.abs(piastres)
        val pounds = abs / 100L
        val rem = abs % 100L
        val sign = if (piastres < 0L) "-" else ""
        val num = if (rem == 0L) {
            String.format(Locale.US, "%s%d", sign, pounds)
        } else {
            String.format(Locale.US, "%s%d.%02d", sign, pounds, rem)
        }
        return "$num ج.م"
    }

    fun formatSignedDiffEgp(diffPiastres: Long): String {
        val abs = kotlin.math.abs(diffPiastres)
        val pounds = abs / 100L
        val rem = abs % 100L
        val sign = when {
            diffPiastres > 0L -> "+"
            diffPiastres < 0L -> "-"
            else -> ""
        }
        val num = if (rem == 0L) {
            String.format(Locale.US, "%s%d", sign, pounds)
        } else {
            String.format(Locale.US, "%s%d.%02d", sign, pounds, rem)
        }
        return "\u2066$num\u2069 ج.م"
    }

    fun poundsText(piastres: Long): String {
        val pounds = (piastres / 100L).coerceAtLeast(0L)
        return String.format(Locale.US, "%d", pounds)
    }

    fun parsePoundsToPiastres(input: String): Long? {
        val normalized = normalizeDigits(input).trim()
        if (normalized.isEmpty()) return null
        val pounds = normalized.toLongOrNull() ?: return null
        if (pounds < 0L || pounds > 1_000_000L) return null
        return pounds * 100L
    }

    fun normalizeDigits(raw: String): String = buildString(raw.length) {
        for (ch in raw) {
            when (ch) {
                in '٠'..'٩' -> append(('0'.code + (ch.code - '٠'.code)).toChar())
                in '۰'..'۹' -> append(('0'.code + (ch.code - '۰'.code)).toChar())
                else -> append(ch)
            }
        }
    }
}
