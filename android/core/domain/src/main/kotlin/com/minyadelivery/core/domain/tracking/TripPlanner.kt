package com.minyadelivery.core.domain.tracking

import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import kotlin.math.ceil
import kotlin.math.max

enum class StopKind {
    /** The place of purchase. */
    SHOP,

    /** The customer's address. */
    CUSTOMER,
}

data class TripStop(val kind: StopKind, val point: GeoPoint)

/** The courier's way to the next stop, by street. */
data class CourierTrip(
    val stop: TripStop,
    val line: TripLine,
    val connectors: List<Pair<GeoPoint, GeoPoint>>,
    /** How far the courier was from the nearest street when the trip was planned. */
    val startOffM: Double = 0.0,
)

/** What the card under the map says about distance and time. */
data class TripProgress(
    val remainingM: Double,
    /**
     * An estimate, never a promise: remaining street distance divided by the city's courier speed.
     * Null while that speed is not known.
     */
    val estimatedMinutes: Int?,
)

object TripPlanner {
    /**
     * The next place the courier must reach: the shop until the purchase, then the customer.
     * Null when that place is not known (for example "any nearby shop").
     */
    fun nextStop(state: OrderState, purchasePoint: GeoPoint?, addressPoint: GeoPoint?): TripStop? = when {
        !state.showsCourier -> null
        state.beforePickup -> purchasePoint?.let { TripStop(StopKind.SHOP, it) }
        else -> addressPoint?.let { TripStop(StopKind.CUSTOMER, it) }
    }

    fun plan(router: StreetRouter, from: GeoPoint, stop: TripStop): CourierTrip? {
        val route = router.route(from, stop.point) ?: return null
        return CourierTrip(
            stop = stop,
            line = TripLine(smoothRouteCorners(route.path)),
            connectors = listOfNotNull(route.endConnector),
            startOffM = route.startConnector?.let { (a, b) -> geoDistM(a, b) } ?: 0.0,
        )
    }

    /**
     * Distance still to go from [courier] along [trip], plus the way onto the street and the last metres
     * to the door. Null when the courier has left the planned streets by more than [OFF_ROUTE_M] beyond
     * where the trip was planned from: plan again.
     */
    fun progress(trip: CourierTrip, courier: GeoPoint, speedKmh: Double?): TripProgress? {
        if (trip.line.points.size < 2) return null
        val (along, off) = trip.line.locate(courier)
        if (off > OFF_ROUTE_M + trip.startOffM) return null
        val door = trip.connectors.lastOrNull()?.let { (a, b) -> geoDistM(a, b) } ?: 0.0
        val remaining = max(0.0, trip.line.lengthM - along) + door + off
        return TripProgress(remaining, speedKmh?.let { estimateMinutes(remaining, it) })
    }

    /** Minutes for [distanceM] at [speedKmh], rounded up, at least 1. */
    fun estimateMinutes(distanceM: Double, speedKmh: Double): Int {
        val metresPerMinute = max(speedKmh, MIN_SPEED_KMH) * 1000.0 / 60.0
        return max(1, ceil(distanceM / metresPerMinute).toInt())
    }

    /** Beyond this distance from the planned streets the trip is planned again. */
    const val OFF_ROUTE_M = 40.0
    private const val MIN_SPEED_KMH = 5.0
}
