package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.Flow

sealed interface LiveEvent {
    data class Positions(val samples: List<CourierSample>) : LiveEvent

    /** The server heard nothing from the courier for a while. */
    data object CourierLost : LiveEvent

    /** Only a hint that something happened: the order itself is read again over HTTPS. */
    data class OrderChanged(val version: Int) : LiveEvent

    data class Connection(val up: Boolean) : LiveEvent
}

/** Watching starts with the first collector and ends with it; it reconnects by itself in between. */
fun interface OrderLive {
    fun watch(orderId: String): Flow<LiveEvent>
}

/** The states in which the customer may see their courier on the map. */
val OrderState.hasCourierOnMap: Boolean
    get() = this in TO_SHOP || this in TO_CUSTOMER || this == OrderState.ARRIVED

private val TO_SHOP = setOf(OrderState.ACCEPTED, OrderState.AT_SOURCE, OrderState.PRICE_PENDING)
private val TO_CUSTOMER = setOf(OrderState.PURCHASED, OrderState.ON_THE_WAY)

/** Where the courier goes next: the shop until the purchase, then the customer. Null when there is nowhere. */
fun nextStopOf(order: OrderDetail): GeoPoint? = when (order.state) {
    in TO_SHOP -> order.purchasePoint
    in TO_CUSTOMER -> order.addressPoint
    else -> null
}

/** One courier's way to one stop. It is worked out again only when they leave it. */
class CourierTrip(val stop: GeoPoint, val line: TripLine, val endDoor: Pair<GeoPoint, GeoPoint>?, val doneBeforeM: Double) {
    private fun along(position: GeoPoint): Double = line.locate(position).alongM

    fun isLeftBy(position: GeoPoint): Boolean = line.locate(position).offM > LEFT_AFTER_M

    fun remainingM(position: GeoPoint): Double = line.lengthM - along(position)

    fun coveredM(position: GeoPoint): Double = doneBeforeM + along(position)

    /** How much of this way is behind the courier, 0 to 1. */
    fun progress(position: GeoPoint): Double {
        val covered = coveredM(position)
        return (covered / max(1.0, covered + remainingM(position))).coerceIn(0.0, 1.0)
    }

    companion object {
        const val LEFT_AFTER_M = 60.0

        fun plan(router: StreetRouter, from: GeoPoint, stop: GeoPoint, doneBeforeM: Double = 0.0): CourierTrip? {
            val route = router.route(from, stop) ?: return null
            return CourierTrip(stop, TripLine(roundCorners(route.path)), route.endDoor, doneBeforeM)
        }

        fun minutes(remainingM: Double, speedKmh: Double): Int =
            max(1, (remainingM / (speedKmh * 1000 / 60)).roundToInt())
    }
}
