package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.tracking.distanceM

/** What the one main button of the order screen does now. Built only from the server's allowed actions. */
sealed interface CourierStep {
    data class Go(val action: CourierAction) : CourierStep

    /** Enter the real price before buying. */
    data object EnterPrice : CourierStep

    /** Bought: needs the receipt photo, then [CourierAction.MARK_PURCHASED]. */
    data object Purchase : CourierStep

    /** Over the budget: nothing to press until the customer says yes. */
    data object WaitForCustomer : CourierStep

    /** Hand over and record the money. */
    data object Deliver : CourierStep

    /** The server allows nothing the app knows: no button. */
    data object Nothing : CourierStep
}

fun stepOf(order: CourierOrder): CourierStep {
    val allowed = order.allowedActions
    return when {
        order.waitsForPriceApproval -> CourierStep.WaitForCustomer
        CourierAction.MARK_PURCHASED in allowed -> CourierStep.Purchase
        CourierAction.ENTER_PRICE in allowed -> CourierStep.EnterPrice
        CourierAction.MARK_DELIVERED in allowed -> CourierStep.Deliver
        CourierAction.ARRIVE_AT_SOURCE in allowed -> CourierStep.Go(CourierAction.ARRIVE_AT_SOURCE)
        CourierAction.START_DELIVERY in allowed -> CourierStep.Go(CourierAction.START_DELIVERY)
        CourierAction.ARRIVE_AT_CUSTOMER in allowed -> CourierStep.Go(CourierAction.ARRIVE_AT_CUSTOMER)
        else -> CourierStep.Nothing
    }
}

/** Where the courier rides next: the shop until the purchase, then the customer. */
fun nextStopOf(order: CourierOrder): GeoPoint? = when (order.state) {
    OrderState.ACCEPTED, OrderState.AT_SOURCE, OrderState.PRICE_PENDING -> order.purchasePoint
    OrderState.PURCHASED, OrderState.ON_THE_WAY, OrderState.ARRIVED -> order.addressPoint
    else -> null
}

/** The customer's details only while the server shows them (accepted through arrived). */
val CourierOrder.showsCustomer: Boolean get() = !customerPhone.isNullOrBlank()


/** Farther than this from the stop, «وصلت» is asked about first (GPS can be wrong, so it is only asked). */
const val ARRIVAL_FAR_M = 250

/** A listed shop this close to the courier is offered first for «اشتريت منين؟». */
const val NEAR_SHOP_M = 80.0

/**
 * The shops to offer for «اشتريت منين؟», at most [max]: the listed ones next to the courier first, nearest first,
 * then the suggested ones.
 */
fun boughtAtChoices(here: GeoPoint?, shops: List<ShopPlace>, suggested: List<ShopPlace>, max: Int = 3): List<ShopPlace> {
    val near = if (here == null) {
        emptyList()
    } else {
        shops.map { it to distanceM(here, it.point) }.filter { it.second <= NEAR_SHOP_M }.sortedBy { it.second }.map { it.first }
    }
    return (near + suggested).distinctBy { it.id }.take(max)
}

/**
 * The distance to show, rounded to 50 m, when [position] is farther than [ARRIVAL_FAR_M] from [stop].
 * Null when near, or when either is unknown: then nothing is asked.
 */
fun farFromStop(position: GeoPoint?, stop: GeoPoint?): Int? {
    if (position == null || stop == null) return null
    val metres = distanceM(position, stop)
    if (metres <= ARRIVAL_FAR_M) return null
    return ((metres + 25) / 50).toInt() * 50
}
