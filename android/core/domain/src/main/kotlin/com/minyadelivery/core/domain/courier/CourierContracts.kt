package com.minyadelivery.core.domain.courier

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.UploadSlot

/** Commands a courier may send (docs/ORDER_STATES.md). Buttons only ever come from `allowed_actions`. */
enum class CourierAction(val wireValue: String) {
    ACCEPT_OFFER("accept_offer"),
    DECLINE_OFFER("decline_offer"),
    ARRIVE_AT_SOURCE("arrive_at_source"),
    ENTER_PRICE("enter_price"),
    MARK_PURCHASED("mark_purchased"),
    START_DELIVERY("start_delivery"),
    ARRIVE_AT_CUSTOMER("arrive_at_customer"),
    MARK_DELIVERED("mark_delivered"),
    ;

    companion object {
        fun fromWire(value: String?): CourierAction? = entries.firstOrNull { it.wireValue == value }
    }
}

/** A photo the courier takes at the shop. */
enum class CourierPhotoKind(val wireValue: String) {
    PRICE("price"),
    RECEIPT("receipt"),
}

data class CourierShift(
    val id: String,
    val cityId: String,
    val startedAt: String,
)

/**
 * An order offered to this courier. The customer's exact point is not part of an offer, and the
 * courier's earnings are never shown here: the partner share is not agreed yet (docs/VISUAL_RULES.md).
 */
data class CourierOffer(
    val orderId: String,
    val version: Int,
    val expiresAtMs: Long?,
    val zoneName: String,
    val addressStreet: String?,
    val requestText: String,
    val purchasePlaceText: String?,
    val purchasePoint: GeoPoint?,
    /** Shop to customer in a straight line, rounded to 100 m; null without a shop point. */
    val tripDistanceM: Int?,
    val budgetPiastres: Long,
    val deliveryFeePiastres: Long,
    val paymentMethod: PaymentMethod,
    val allowedActions: List<CourierAction>,
)

data class CourierOrder(
    val id: String,
    val cityId: String,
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
    /** What the courier collects at the door. The server decides it; the app never computes it. */
    val amountDuePiastres: Long?,
    val collectedPiastres: Long?,
    val allowedActions: List<CourierAction>,
)

data class CourierCurrent(
    val offer: CourierOffer?,
    val order: CourierOrder?,
    val shift: CourierShift?,
)

/** Payload of a courier command. Only the fields the action takes are sent. */
data class CourierCommandPayload(
    val reason: String? = null,
    val quotedPricePiastres: Long? = null,
    val priceAttachmentPath: String? = null,
    val receiptAttachmentPath: String? = null,
    val collectedPiastres: Long? = null,
)

data class CourierCommandResult(
    val orderId: String,
    val state: OrderState,
    val version: Int,
)

interface CourierApi {
    suspend fun current(): Result<CourierCurrent>

    suspend fun startShift(): Result<CourierShift>

    suspend fun endShift(): Result<Unit>

    suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        payload: CourierCommandPayload = CourierCommandPayload(),
    ): Result<CourierCommandResult>

    suspend fun createUploadSlot(
        orderId: String,
        kind: CourierPhotoKind,
        contentType: String,
        sizeBytes: Long,
    ): Result<UploadSlot>

    suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray): Result<Unit>
}

/** What the courier's own live socket reports. */
sealed interface CourierLinkEvent {
    data class Link(val link: com.minyadelivery.core.domain.tracking.TrackingLink) : CourierLinkEvent

    /** The hub's `cfg`: sending intervals. */
    data class Cadence(val cadence: LocationCadence) : CourierLinkEvent

    /** One of this courier's orders changed; refetch `GET /v1/courier/current`. */
    data class OrderChanged(val orderId: String, val version: Int) : CourierLinkEvent
}

/**
 * The courier's live socket while on shift. [events] keeps it open and reconnects; [send] puts a
 * `loc` frame on the open socket and says false when there is none (the frame is simply lost).
 */
interface CourierLink {
    fun events(): kotlinx.coroutines.flow.Flow<CourierLinkEvent>

    fun send(frame: String): Boolean
}
