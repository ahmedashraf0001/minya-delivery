package com.minyadelivery.feature.order

import android.content.res.Resources
import com.minyadelivery.core.designsystem.components.StateBadgeTone
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.REASON_NO_COURIER
import com.minyadelivery.core.domain.REASON_PRICE_REFUSED
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import java.time.Instant
import java.util.Locale

data class ArabicErrorMessage(
    val title: String,
    val body: String,
    val isOffline: Boolean = false,
)

data class OrderStatePresentation(
    val badge: String,
    val title: String,
    val subtitle: String,
    val tone: StateBadgeTone,
)

object OrderCopy {

    /** [finePiastres]: what the customer owes, for a send refused over an unpaid fine (GET /v1/me/fines). */
    fun mapApiError(res: Resources, error: Throwable, moneyMoved: Boolean = false, finePiastres: Long? = null): ArabicErrorMessage {
        val moneyNote = if (moneyMoved) {
            res.getString(R.string.order_err_money_moved)
        } else {
            res.getString(R.string.order_err_no_money_moved)
        }
        return when (error) {
            is ApiError.Offline -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_offline_title),
                body = res.getString(R.string.order_err_offline_body, moneyNote),
                isOffline = true,
            )

            is ApiError.Timeout -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_timeout_title),
                body = res.getString(R.string.order_err_timeout_body, moneyNote),
                isOffline = true,
            )

            is ApiError.RateLimited -> {
                val waitSeconds = error.retryAfterSeconds
                ArabicErrorMessage(
                    title = res.getString(R.string.order_err_rate_limited_title),
                    body = if (waitSeconds != null) {
                        res.getString(R.string.order_err_rate_limited_wait_body, moneyNote, waitSeconds)
                    } else {
                        res.getString(R.string.order_err_rate_limited_body, moneyNote)
                    },
                )
            }

            is ApiError.GuardFailed -> when (error.reason) {
                "outside_zone" -> ArabicErrorMessage(
                    title = res.getString(R.string.order_err_outside_zone_title),
                    body = res.getString(R.string.order_err_outside_zone_body),
                )

                "budget_exceeds_max",
                "budget_exceeds_first_order_max",
                -> ArabicErrorMessage(
                    title = res.getString(R.string.order_err_budget_exceeds_title),
                    body = res.getString(R.string.order_err_budget_exceeds_body, moneyNote),
                )

                "fine_unpaid" -> ArabicErrorMessage(
                    title = finePiastres?.takeIf { it > 0L }
                        ?.let { res.getString(R.string.order_err_fine_unpaid_amount_title, MoneyFormatter.formatEgp(it)) }
                        ?: res.getString(R.string.order_err_fine_unpaid_title),
                    body = res.getString(R.string.order_err_fine_unpaid_body, moneyNote),
                )

                "blocked" -> ArabicErrorMessage(
                    title = res.getString(R.string.order_err_blocked_title),
                    body = res.getString(R.string.order_err_blocked_body, moneyNote),
                )

                "payment_method_disabled" -> ArabicErrorMessage(
                    title = res.getString(R.string.order_err_payment_disabled_title),
                    body = res.getString(R.string.order_err_payment_disabled_body, moneyNote),
                )

                else -> ArabicErrorMessage(
                    title = res.getString(R.string.order_err_guard_generic_title),
                    body = res.getString(R.string.order_err_guard_generic_body, moneyNote),
                )
            }

            is ApiError.NotFound -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_not_found_title),
                body = res.getString(R.string.order_err_not_found_body, moneyNote),
            )

            is ApiError.PayloadTooLarge -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_payload_too_large_title),
                body = res.getString(R.string.order_err_payload_too_large_body, moneyNote),
            )

            is ApiError.IdempotencyMismatch, is ApiError.OrderAlreadyExists -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_idempotency_title),
                body = res.getString(R.string.order_err_idempotency_body, moneyNote),
            )

            is ApiError.Unauthenticated -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_unauthenticated_title),
                body = res.getString(R.string.order_err_unauthenticated_body, moneyNote),
            )

            else -> ArabicErrorMessage(
                title = res.getString(R.string.order_err_generic_title),
                body = res.getString(R.string.order_err_generic_body, moneyNote),
            )
        }
    }

    fun paymentMethodLabel(res: Resources, method: PaymentMethod): String = when (method) {
        PaymentMethod.CASH -> res.getString(R.string.order_payment_cash)
        PaymentMethod.VODAFONE_CASH -> res.getString(R.string.order_payment_vodafone_cash)
        PaymentMethod.INSTAPAY -> res.getString(R.string.order_payment_instapay)
    }

    /** [tripFeePiastres]: set when cancelling now makes a fine (the order's cancel_costs_fee). */
    fun cancelMoneyNotice(res: Resources, paymentState: PaymentState, tripFeePiastres: Long? = null): String {
        val fee = tripFeePiastres?.let { res.getString(R.string.order_cancel_notice_fee, MoneyFormatter.formatEgp(it)) }
        return when {
            paymentState.hasMoneyMoved -> listOfNotNull(res.getString(R.string.order_cancel_notice_refund), fee).joinToString(" ")
            fee != null -> fee
            else -> res.getString(R.string.order_cancel_notice_no_charge)
        }
    }

    /** What the cancel or refusal confirm says: the trip fee when it would be due, else nothing to pay. */
    fun cancelMoneyNotice(res: Resources, order: OrderDetail): String =
        cancelMoneyNotice(res, order.paymentState, order.deliveryFeePiastres.takeIf { order.cancelCostsFee })

    fun statePresentation(
        res: Resources,
        state: OrderState,
        needsClarification: Boolean,
        allowedActions: List<OrderAction>,
        courierName: String?,
        paymentState: PaymentState,
        reason: String? = null,
    ): OrderStatePresentation = when (state) {
        OrderState.SUBMITTED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_review_badge),
            title = res.getString(R.string.order_state_review_title),
            subtitle = res.getString(R.string.order_state_review_subtitle),
            tone = StateBadgeTone.YELLOW,
        )

        OrderState.IN_REVIEW -> if (needsClarification) {
            OrderStatePresentation(
                badge = res.getString(R.string.order_state_clarification_badge),
                title = res.getString(R.string.order_state_clarification_title),
                subtitle = res.getString(R.string.order_state_clarification_subtitle),
                tone = StateBadgeTone.YELLOW,
            )
        } else {
            OrderStatePresentation(
                badge = res.getString(R.string.order_state_review_badge),
                title = res.getString(R.string.order_state_review_title),
                subtitle = res.getString(R.string.order_state_review_subtitle),
                tone = StateBadgeTone.YELLOW,
            )
        }

        OrderState.APPROVED,
        OrderState.OFFERED,
        -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_finding_courier_badge),
            title = res.getString(R.string.order_state_finding_courier_title),
            subtitle = res.getString(R.string.order_state_finding_courier_subtitle),
            tone = StateBadgeTone.TEAL,
        )

        OrderState.ACCEPTED -> {
            val name = courierName?.takeIf { it.isNotBlank() } ?: res.getString(R.string.order_courier_default_name)
            OrderStatePresentation(
                badge = res.getString(R.string.order_state_accepted_badge),
                title = res.getString(R.string.order_state_accepted_title, name),
                subtitle = res.getString(R.string.order_state_accepted_subtitle),
                tone = StateBadgeTone.TEAL,
            )
        }

        OrderState.AT_SOURCE -> {
            val name = courierName?.takeIf { it.isNotBlank() } ?: res.getString(R.string.order_courier_default_name)
            OrderStatePresentation(
                badge = res.getString(R.string.order_state_at_source_badge),
                title = res.getString(R.string.order_state_at_source_title, name),
                subtitle = res.getString(R.string.order_state_at_source_subtitle),
                tone = StateBadgeTone.TEAL,
            )
        }

        OrderState.PRICE_PENDING -> {
            val name = courierName?.takeIf { it.isNotBlank() } ?: res.getString(R.string.order_courier_default_name)
            if (OrderAction.APPROVE_PRICE in allowedActions) {
                OrderStatePresentation(
                    badge = res.getString(R.string.order_state_price_pending_badge),
                    title = res.getString(R.string.order_state_price_pending_title),
                    subtitle = res.getString(R.string.order_state_price_pending_subtitle, name),
                    tone = StateBadgeTone.RED,
                )
            } else {
                OrderStatePresentation(
                    badge = res.getString(R.string.order_state_buying_badge),
                    title = res.getString(R.string.order_state_buying_title, name),
                    subtitle = res.getString(R.string.order_state_buying_subtitle),
                    tone = StateBadgeTone.TEAL,
                )
            }
        }

        OrderState.PURCHASED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_purchased_badge),
            title = res.getString(R.string.order_state_purchased_title),
            subtitle = res.getString(R.string.order_state_purchased_subtitle),
            tone = StateBadgeTone.TEAL,
        )

        OrderState.ON_THE_WAY -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_on_the_way_badge),
            title = res.getString(R.string.order_state_on_the_way_title),
            subtitle = res.getString(R.string.order_state_on_the_way_subtitle),
            tone = StateBadgeTone.TEAL,
        )

        OrderState.ARRIVED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_arrived_badge),
            title = res.getString(R.string.order_state_arrived_title),
            subtitle = res.getString(R.string.order_state_arrived_subtitle),
            tone = StateBadgeTone.YELLOW,
        )

        OrderState.DELIVERED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_delivered_badge),
            title = res.getString(R.string.order_state_delivered_title),
            subtitle = res.getString(R.string.order_state_delivered_subtitle),
            tone = StateBadgeTone.TEAL,
        )

        OrderState.UNAVAILABLE -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_unavailable_badge),
            title = res.getString(
                if (reason == REASON_NO_COURIER) R.string.order_state_no_courier_title else R.string.order_state_unavailable_title,
            ),
            subtitle = if (paymentState.hasMoneyMoved) {
                res.getString(R.string.order_state_refund_subtitle)
            } else {
                res.getString(R.string.order_state_no_charge_subtitle)
            },
            tone = StateBadgeTone.RED,
        )

        OrderState.CANCELLED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_cancelled_badge),
            title = res.getString(
                if (reason == REASON_PRICE_REFUSED) R.string.order_state_price_refused_title else R.string.order_state_cancelled_title,
            ),
            subtitle = if (paymentState.hasMoneyMoved) {
                res.getString(R.string.order_state_refund_subtitle)
            } else {
                res.getString(R.string.order_state_no_charge_subtitle)
            },
            tone = StateBadgeTone.PAPER,
        )

        OrderState.REFUSED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_refused_badge),
            title = res.getString(R.string.order_state_refused_title),
            subtitle = res.getString(R.string.order_state_refused_subtitle),
            tone = StateBadgeTone.RED,
        )

        OrderState.FAILED -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_failed_badge),
            title = res.getString(R.string.order_state_failed_title),
            subtitle = if (paymentState.hasMoneyMoved) {
                res.getString(R.string.order_state_refund_subtitle)
            } else {
                res.getString(R.string.order_state_no_charge_subtitle)
            },
            tone = StateBadgeTone.RED,
        )

        OrderState.UPDATING -> OrderStatePresentation(
            badge = res.getString(R.string.order_state_updating_badge),
            title = res.getString(R.string.order_state_updating_title),
            subtitle = res.getString(R.string.order_state_updating_subtitle),
            tone = StateBadgeTone.PAPER,
        )
    }

    fun noticeText(res: Resources, notice: OrderNotice): String = when (notice) {
        OrderNotice.STATE_CHANGED -> res.getString(R.string.order_notice_state_changed)
        OrderNotice.EDIT_KEPT_AS_DRAFT -> res.getString(R.string.order_notice_edit_kept_as_draft)
    }

    /** A short code to read over the phone, until orders get a number of their own. */
    fun orderCode(res: Resources, orderId: String): String =
        res.getString(R.string.order_code, orderId.take(8).uppercase(Locale.US))

    fun statePresentation(res: Resources, order: OrderDetail): OrderStatePresentation = statePresentation(
        res = res,
        state = order.state,
        needsClarification = order.needsClarification,
        allowedActions = order.allowedActions,
        courierName = order.courierName,
        paymentState = order.paymentState,
        reason = order.reason,
    )

    fun statePresentation(res: Resources, order: OrderSummary): OrderStatePresentation = statePresentation(
        res = res,
        state = order.state,
        needsClarification = order.needsClarification,
        allowedActions = order.allowedActions,
        courierName = order.courierName,
        paymentState = order.paymentState,
    )

    /** Whole minutes from [iso] to [nowMs]; null when the time cannot be read or lies ahead. */
    fun minutesSince(iso: String, nowMs: Long): Long? =
        runCatching { (nowMs - Instant.parse(iso).toEpochMilli()) / 60_000L }.getOrNull()?.takeIf { it >= 0L }
}
