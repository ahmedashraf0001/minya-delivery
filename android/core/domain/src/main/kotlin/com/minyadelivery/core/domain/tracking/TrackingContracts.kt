package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import kotlinx.coroutines.flow.Flow

/** One position of the customer's courier, as the hub sent it (docs/REALTIME_PROTOCOL.md, `Point`). */
data class CourierFix(
    /** Server time, unix milliseconds. */
    val atMs: Long,
    val point: GeoPoint,
    /** 0 to 359, 0 is north. */
    val bearingDeg: Int,
    val speedMps: Double,
    val accuracyM: Int,
)

/** State of the live link, as the customer should read it. */
enum class TrackingLink {
    CONNECTING,
    LIVE,

    /** No link right now; the app tries again by itself. */
    DOWN,

    /** The same order was opened on another screen or phone, so this one stays quiet (close code 4001). */
    REPLACED,

    /** The server gives no live link for this order (not assigned, or finished). */
    UNAVAILABLE,
}

sealed interface TrackingUpdate {
    data class Link(val link: TrackingLink) : TrackingUpdate

    /** Positions in time order; [receivedAtMs] is the phone's clock when the frame arrived. */
    data class Positions(val fixes: List<CourierFix>, val receivedAtMs: Long) : TrackingUpdate

    /** The courier sent nothing for 90 s. */
    data class Lost(val atMs: Long) : TrackingUpdate

    /** The order changed on the server; read it again over HTTPS. Carries nothing else on purpose. */
    data class OrderChanged(val eventId: String, val version: Int) : TrackingUpdate
}

/** Live link for one order of the signed-in customer. Collecting starts it, cancelling stops it. */
fun interface CourierTracker {
    fun track(orderId: String): Flow<TrackingUpdate>
}

/** States in which the server lets a customer see their courier (`app.courier_can_see_customer`). */
val OrderState.showsCourier: Boolean
    get() = this == OrderState.ACCEPTED ||
        this == OrderState.AT_SOURCE ||
        this == OrderState.PRICE_PENDING ||
        this == OrderState.PURCHASED ||
        this == OrderState.ON_THE_WAY ||
        this == OrderState.ARRIVED

/** The courier still has to reach the place of purchase. */
val OrderState.beforePickup: Boolean
    get() = this == OrderState.ACCEPTED || this == OrderState.AT_SOURCE || this == OrderState.PRICE_PENDING

/** The town's street router, loaded once. Null when the street data cannot be read: then no trip is drawn. */
fun interface StreetRouterSource {
    suspend fun router(): StreetRouter?
}
