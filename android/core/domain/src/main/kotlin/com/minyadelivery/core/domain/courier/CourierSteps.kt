package com.minyadelivery.core.domain.courier

import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.tracking.StopKind
import com.minyadelivery.core.domain.tracking.TripStop

/** Where the courier is in an active order. The screen shows one step at a time. */
enum class CourierStepKind {
    GO_TO_SHOP,
    ENTER_PRICE,

    /** Price above the budget, the customer has not approved it yet: buying stays locked. */
    WAIT_FOR_APPROVAL,
    BUY_WITH_RECEIPT,
    START_DELIVERY,
    GO_TO_CUSTOMER,
    HAND_OVER,

    /** A state this app does not know, or one with nothing for the courier to do. */
    WAITING,
}

data class CourierStep(
    val kind: CourierStepKind,
    /** The step's main button; null when the server does not allow it now. */
    val primary: CourierAction?,
    /** While the price waits, the courier may send a corrected one. */
    val canReenterPrice: Boolean,
    /** Where the map leads; null when there is no point to go to. */
    val target: TripStop?,
)

object CourierSteps {
    fun of(order: CourierOrder): CourierStep {
        val allowed = order.allowedActions.toSet()
        fun allow(action: CourierAction) = action.takeIf { it in allowed }
        val shop = order.purchasePoint?.let { TripStop(StopKind.SHOP, it) }
        val customer = order.addressPoint?.let { TripStop(StopKind.CUSTOMER, it) }
        return when (order.state) {
            OrderState.ACCEPTED -> CourierStep(
                CourierStepKind.GO_TO_SHOP, allow(CourierAction.ARRIVE_AT_SOURCE), false, shop,
            )
            OrderState.AT_SOURCE -> CourierStep(
                CourierStepKind.ENTER_PRICE, allow(CourierAction.ENTER_PRICE), false, null,
            )
            OrderState.PRICE_PENDING -> {
                val buy = allow(CourierAction.MARK_PURCHASED)
                CourierStep(
                    kind = if (buy != null) CourierStepKind.BUY_WITH_RECEIPT else CourierStepKind.WAIT_FOR_APPROVAL,
                    primary = buy,
                    canReenterPrice = CourierAction.ENTER_PRICE in allowed,
                    target = null,
                )
            }
            OrderState.PURCHASED -> CourierStep(
                CourierStepKind.START_DELIVERY, allow(CourierAction.START_DELIVERY), false, customer,
            )
            OrderState.ON_THE_WAY -> CourierStep(
                CourierStepKind.GO_TO_CUSTOMER, allow(CourierAction.ARRIVE_AT_CUSTOMER), false, customer,
            )
            OrderState.ARRIVED -> CourierStep(
                CourierStepKind.HAND_OVER,
                allow(CourierAction.MARK_DELIVERED)?.takeIf { order.amountDuePiastres != null },
                false,
                null,
            )
            else -> CourierStep(CourierStepKind.WAITING, null, false, null)
        }
    }

    /** Steps in order, for the progress row: index of the current one among [ORDERED]. */
    val ORDERED: List<CourierStepKind> = listOf(
        CourierStepKind.GO_TO_SHOP,
        CourierStepKind.ENTER_PRICE,
        CourierStepKind.BUY_WITH_RECEIPT,
        CourierStepKind.GO_TO_CUSTOMER,
        CourierStepKind.HAND_OVER,
    )

    fun progressIndex(kind: CourierStepKind): Int = when (kind) {
        CourierStepKind.GO_TO_SHOP -> 0
        CourierStepKind.ENTER_PRICE -> 1
        CourierStepKind.WAIT_FOR_APPROVAL, CourierStepKind.BUY_WITH_RECEIPT -> 2
        CourierStepKind.START_DELIVERY, CourierStepKind.GO_TO_CUSTOMER -> 3
        CourierStepKind.HAND_OVER -> 4
        CourierStepKind.WAITING -> -1
    }
}
