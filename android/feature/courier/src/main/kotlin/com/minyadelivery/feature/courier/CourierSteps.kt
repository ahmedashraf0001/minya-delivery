package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.ShopPlace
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


/** A listed shop this close to the courier at the purchase is taken as where they bought. */
const val NEAR_SHOP_M = 80.0

/** Where the courier bought, for the shop list to learn: the shop they picked, else the listed one next to them. */
fun boughtAtShop(picked: ShopPlace?, here: GeoPoint?, shops: List<ShopPlace>): ShopPlace? {
    if (picked != null) return picked
    if (here == null) return null
    return shops.map { it to distanceM(here, it.point) }.filter { it.second <= NEAR_SHOP_M }.minByOrNull { it.second }?.first
}

/** The five stops of the tracker, in order: المحل، السعر، الشراء، الزبون، التحصيل. */
enum class TrackerStop { SHOP, PRICE, PURCHASE, CUSTOMER, COLLECT }

/** Which stop of the tracker the order is at now. */
fun trackerStopOf(order: CourierOrder): TrackerStop = when (order.state) {
    OrderState.ACCEPTED -> TrackerStop.SHOP
    OrderState.AT_SOURCE -> TrackerStop.PRICE
    OrderState.PRICE_PENDING -> if (order.waitsForPriceApproval) TrackerStop.PRICE else TrackerStop.PURCHASE
    OrderState.PURCHASED, OrderState.ON_THE_WAY -> TrackerStop.CUSTOMER
    else -> TrackerStop.COLLECT
}

/** How much of the screen the card takes: driving about 30%, an act about 50%, the price pad about 70%. */
fun cardFraction(order: CourierOrder): Float = when (stepOf(order)) {
    CourierStep.EnterPrice -> 0.70f
    is CourierStep.Go -> if (order.state == OrderState.ACCEPTED || order.state == OrderState.ON_THE_WAY || order.state == OrderState.PURCHASED) 0.30f else 0.50f
    else -> 0.50f
}

/** The first step has a car-length lock: «وصلت المحل» opens only this close to the shop. */
const val ARRIVE_LOCK_M = 100

/**
 * The distance to show on the locked «وصلت المحل», rounded to 50 m, while [position] is beyond [ARRIVE_LOCK_M] of
 * [stop]. Null when near, or when either is unknown: then nothing is locked (GPS can be wrong, nobody is trapped).
 */
fun lockedDistance(position: GeoPoint?, stop: GeoPoint?): Int? {
    if (position == null || stop == null) return null
    val metres = distanceM(position, stop)
    if (metres <= ARRIVE_LOCK_M) return null
    return ((metres + 25) / 50).toInt() * 50
}

/** What the order looks like once [action] is accepted, before the server says so (used while offline). Null: the order is over. */
fun afterAction(order: CourierOrder, action: CourierAction): CourierOrder? = when (action) {
    CourierAction.ARRIVE_AT_SOURCE -> order.copy(state = OrderState.AT_SOURCE, allowedActions = listOf(CourierAction.ENTER_PRICE))
    CourierAction.MARK_PURCHASED -> order.copy(state = OrderState.PURCHASED, allowedActions = listOf(CourierAction.START_DELIVERY))
    CourierAction.START_DELIVERY -> order.copy(state = OrderState.ON_THE_WAY, allowedActions = listOf(CourierAction.ARRIVE_AT_CUSTOMER))
    CourierAction.ARRIVE_AT_CUSTOMER -> order.copy(state = OrderState.ARRIVED, allowedActions = listOf(CourierAction.MARK_DELIVERED))
    CourierAction.MARK_DELIVERED, CourierAction.CLOSE_UNAVAILABLE -> null
    else -> order
}
