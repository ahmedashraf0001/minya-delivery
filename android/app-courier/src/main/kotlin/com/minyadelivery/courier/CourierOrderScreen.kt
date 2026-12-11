package com.minyadelivery.courier

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.CourierStep
import com.minyadelivery.core.domain.courier.CourierStepKind
import com.minyadelivery.core.domain.courier.CourierSteps
import com.minyadelivery.core.map.MinyaTrackingMap
import com.minyadelivery.core.map.TrackingMapModel

/** The courier's own position, the way to the next stop, and both stops. */
fun courierMapModel(work: CourierWorkState, route: CourierRoute): TrackingMapModel = TrackingMapModel(
    fixes = work.fixes,
    fixesVersion = work.fixesVersion,
    fixesReceivedAtMs = work.fixes.lastOrNull()?.atMs ?: 0L,
    lost = false,
    trip = route.trip,
    shop = work.order?.purchasePoint,
    customer = work.order?.addressPoint,
)

/** The courier's own map: playback barely behind, since the positions come from this phone. */
private const val OWN_PLAYBACK_DELAY_MS = 1_500L

@Composable
fun CourierOrderContent(
    state: CourierHomeUiState,
    onPrimary: () -> Unit,
    onResendPrice: () -> Unit,
    onPriceChange: (String) -> Unit,
    onTakePhoto: (CourierPhotoKind) -> Unit,
    onCall: (String) -> Unit,
    onDismissProblem: () -> Unit,
    modifier: Modifier = Modifier,
    showMap: Boolean = true,
) {
    val order = state.work.order ?: return
    val step = state.step ?: CourierSteps.of(order)
    val colors = MinyaTheme.colors
    val busy = state.work.pending != null

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("courier_order_root"),
    ) {
        val mapHeight = maxHeight * 0.42f
        Column(modifier = Modifier.fillMaxSize()) {
            if (showMap) {
                MinyaTrackingMap(
                    model = courierMapModel(state.work, state.route),
                    followLabel = stringResource(R.string.courier_follow_me),
                    playbackDelayMs = OWN_PLAYBACK_DELAY_MS,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(mapHeight)
                        .testTag("courier_order_map"),
                )
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                StepHeader(step = step, remainingM = state.route.progress?.remainingM)
                CourierLinkNote(link = state.work.link)
                CourierProblemBanner(problem = state.work.problem, onDismiss = onDismissProblem)
                StepBody(
                    order = order,
                    step = step,
                    state = state,
                    busy = busy,
                    onPriceChange = onPriceChange,
                    onTakePhoto = onTakePhoto,
                )
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                primaryLabel(order, step)?.let { label ->
                    PrimaryButton(
                        text = label,
                        onClick = onPrimary,
                        enabled = !busy && primaryReady(state, step),
                        loading = busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("courier_step_primary"),
                    )
                }
                if (step.kind == CourierStepKind.WAIT_FOR_APPROVAL && step.canReenterPrice) {
                    SecondaryButton(
                        text = stringResource(R.string.courier_action_resend_price),
                        onClick = onResendPrice,
                        enabled = !busy && state.typedPricePiastres != null,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("courier_resend_price"),
                    )
                }
                val phone = order.customerPhone
                if (!phone.isNullOrBlank()) {
                    SecondaryButton(
                        text = stringResource(R.string.courier_action_call_customer),
                        onClick = { onCall(phone) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("courier_call_customer"),
                    )
                }
            }
        }
    }
}

@Composable
private fun StepHeader(step: CourierStep, remainingM: Double?) {
    val colors = MinyaTheme.colors
    val index = CourierSteps.progressIndex(step.kind)
    val total = CourierSteps.ORDERED.size
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        if (index >= 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
                repeat(total) { i ->
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(6.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(if (i <= index) colors.teal else colors.paperPress),
                    )
                }
            }
            Text(
                text = stringResource(R.string.courier_steps_progress, index + 1, total),
                style = MinyaTheme.typography.secondaryTabular,
                color = colors.ink2,
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = stringResource(stepTitle(step.kind)),
                style = MinyaTheme.typography.screenQuestion,
                color = colors.ink,
                modifier = Modifier
                    .weight(1f)
                    .testTag("courier_step_title"),
            )
            if (remainingM != null && step.target != null) {
                Text(
                    text = stringResource(R.string.courier_remaining, distanceText(remainingM)),
                    style = MinyaTheme.typography.secondaryTabular,
                    color = colors.teal,
                    modifier = Modifier.testTag("courier_step_remaining"),
                )
            }
        }
    }
}

@Composable
private fun StepBody(
    order: CourierOrder,
    step: CourierStep,
    state: CourierHomeUiState,
    busy: Boolean,
    onPriceChange: (String) -> Unit,
    onTakePhoto: (CourierPhotoKind) -> Unit,
) {
    val colors = MinyaTheme.colors
    when (step.kind) {
        CourierStepKind.GO_TO_SHOP, CourierStepKind.ENTER_PRICE, CourierStepKind.WAIT_FOR_APPROVAL,
        CourierStepKind.BUY_WITH_RECEIPT,
        -> CourierCard {
            CourierInfoRow(
                stringResource(R.string.courier_order_shop),
                order.purchasePlaceText ?: stringResource(R.string.courier_offer_any_shop),
            )
            CourierInfoRow(stringResource(R.string.courier_offer_request), order.requestText)
            CourierInfoRow(stringResource(R.string.courier_offer_budget), money(order.budgetPiastres))
        }
        else -> CourierCard {
            order.customerName?.let { CourierInfoRow(stringResource(R.string.courier_order_customer), it) }
            CourierInfoRow(stringResource(R.string.courier_order_address), "${order.zoneName} · ${order.addressStreet}")
            order.addressLandmark?.let { CourierInfoRow(stringResource(R.string.courier_order_landmark), it) }
            CourierInfoRow(stringResource(R.string.courier_offer_payment), paymentLabel(order.paymentMethod))
        }
    }

    when (step.kind) {
        CourierStepKind.ENTER_PRICE -> {
            PriceInput(state = state, busy = busy, onPriceChange = onPriceChange)
            PhotoButton(
                hasPhoto = state.input.pricePhoto != null,
                addText = stringResource(R.string.courier_price_photo_add),
                enabled = !busy,
                onClick = { onTakePhoto(CourierPhotoKind.PRICE) },
                tag = "courier_price_photo",
            )
        }
        CourierStepKind.WAIT_FOR_APPROVAL -> {
            Text(
                text = stringResource(
                    R.string.courier_wait_approval_body,
                    money(order.quotedPricePiastres ?: 0L),
                ),
                style = MinyaTheme.typography.body,
                color = colors.ink,
                modifier = Modifier.testTag("courier_wait_approval"),
            )
            if (step.canReenterPrice) PriceInput(state = state, busy = busy, onPriceChange = onPriceChange)
        }
        CourierStepKind.BUY_WITH_RECEIPT -> {
            order.quotedPricePiastres?.let {
                CourierInfoRow(stringResource(R.string.courier_price_label), money(it))
            }
            PhotoButton(
                hasPhoto = state.input.receiptPhoto != null,
                addText = stringResource(R.string.courier_receipt_photo_add),
                enabled = !busy,
                onClick = { onTakePhoto(CourierPhotoKind.RECEIPT) },
                tag = "courier_receipt_photo",
            )
        }
        CourierStepKind.HAND_OVER -> {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.card))
                    .background(colors.tealSoft)
                    .padding(MinyaSpacing.s16)
                    .testTag("courier_amount_due"),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Text(
                    text = stringResource(R.string.courier_amount_due_label),
                    style = MinyaTheme.typography.secondary,
                    color = colors.ink2,
                )
                Text(
                    text = order.amountDuePiastres?.let(::money) ?: stringResource(R.string.courier_amount_due_waiting),
                    style = MinyaTheme.typography.largeNumber,
                    color = colors.ink,
                )
            }
        }
        else -> Unit
    }
    if (state.input.photoUnreadable) {
        Text(
            text = stringResource(R.string.courier_photo_failed_to_read),
            style = MinyaTheme.typography.secondary,
            color = colors.red,
        )
    }
}

@Composable
private fun PriceInput(state: CourierHomeUiState, busy: Boolean, onPriceChange: (String) -> Unit) {
    MinyaTextField(
        value = state.input.priceText,
        onValueChange = onPriceChange,
        label = stringResource(R.string.courier_price_label),
        placeholder = stringResource(R.string.courier_price_placeholder),
        prefix = stringResource(R.string.courier_currency),
        enabled = !busy,
        forceLtrInput = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        inputModifier = Modifier.testTag("courier_price_input"),
    )
    val order = state.work.order
    if (state.priceOverBudget && order != null) {
        Text(
            text = stringResource(R.string.courier_price_over_budget, money(order.budgetPiastres)),
            style = MinyaTheme.typography.secondary,
            color = MinyaTheme.colors.ink2,
            modifier = Modifier.testTag("courier_price_over_budget"),
        )
    }
}

@Composable
private fun PhotoButton(hasPhoto: Boolean, addText: String, enabled: Boolean, onClick: () -> Unit, tag: String) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        if (hasPhoto) {
            Box(
                modifier = Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(MinyaTheme.colors.teal),
            )
            Text(
                text = stringResource(R.string.courier_photo_ready),
                style = MinyaTheme.typography.bodyBold,
                color = MinyaTheme.colors.teal,
                modifier = Modifier.weight(1f),
            )
        }
        SecondaryButton(
            text = if (hasPhoto) stringResource(R.string.courier_photo_retake) else addText,
            onClick = onClick,
            enabled = enabled,
            modifier = (if (hasPhoto) Modifier else Modifier.fillMaxWidth()).testTag(tag),
        )
    }
}

private fun stepTitle(kind: CourierStepKind): Int = when (kind) {
    CourierStepKind.GO_TO_SHOP -> R.string.courier_step_go_to_shop
    CourierStepKind.ENTER_PRICE -> R.string.courier_step_enter_price
    CourierStepKind.WAIT_FOR_APPROVAL -> R.string.courier_step_wait_approval
    CourierStepKind.BUY_WITH_RECEIPT -> R.string.courier_step_buy
    CourierStepKind.START_DELIVERY -> R.string.courier_step_start_delivery
    CourierStepKind.GO_TO_CUSTOMER -> R.string.courier_step_go_to_customer
    CourierStepKind.HAND_OVER -> R.string.courier_step_hand_over
    CourierStepKind.WAITING -> R.string.courier_step_waiting
}

@Composable
private fun primaryLabel(order: CourierOrder, step: CourierStep): String? = when (step.kind) {
    CourierStepKind.GO_TO_SHOP -> stringResource(R.string.courier_action_arrived_shop)
    CourierStepKind.ENTER_PRICE -> stringResource(R.string.courier_action_send_price)
    CourierStepKind.BUY_WITH_RECEIPT -> stringResource(R.string.courier_action_purchased)
    CourierStepKind.START_DELIVERY -> stringResource(R.string.courier_action_start_delivery)
    CourierStepKind.GO_TO_CUSTOMER -> stringResource(R.string.courier_action_arrived_customer)
    CourierStepKind.HAND_OVER -> stringResource(
        R.string.courier_action_delivered,
        money(order.amountDuePiastres ?: 0L),
    )
    CourierStepKind.WAIT_FOR_APPROVAL, CourierStepKind.WAITING -> null
}

/** The primary button needs the step's own input, and the server's permission. */
private fun primaryReady(state: CourierHomeUiState, step: CourierStep): Boolean = when (step.kind) {
    CourierStepKind.ENTER_PRICE -> step.primary != null && state.typedPricePiastres != null
    CourierStepKind.BUY_WITH_RECEIPT -> step.primary != null && state.input.receiptPhoto != null
    else -> step.primary != null
}

