package com.minyadelivery.feature.order

import androidx.compose.foundation.border
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import kotlinx.coroutines.delay
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import com.minyadelivery.core.designsystem.components.SceneClipboard
import com.minyadelivery.core.designsystem.components.SceneHouse
import com.minyadelivery.core.designsystem.components.ScenePhone
import com.minyadelivery.core.designsystem.components.SceneReceipt
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneShop
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.SetupSkip
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SpotIllustration
import android.graphics.BitmapFactory
import com.minyadelivery.core.designsystem.components.RiderLoader
import com.minyadelivery.core.designsystem.components.riseIn
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaMultilineTextField
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderFine
import com.minyadelivery.core.domain.OrderPhoto
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.tracking.hasCourierOnMap
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MapPointMarker
import com.minyadelivery.core.map.MinyaPointsMap
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun OrderDetailScreen(
    viewModel: OrderDetailViewModel,
    trackingViewModel: OrderTrackingViewModel,
    town: BundledTown,
    onBack: () -> Unit,
    onOrderAgain: (OrderDetail) -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val tracking by trackingViewModel.uiState.collectAsStateWithLifecycle()
    val resources = LocalResources.current
    val lifecycleOwner = LocalLifecycleOwner.current

    BackHandler(onBack = onBack)

    LaunchedEffect(state.order) { state.order?.let(trackingViewModel::onOrder) }
    LaunchedEffect(viewModel, trackingViewModel) {
        trackingViewModel.orderChanges.collect { viewModel.refreshNow() }
    }

    DisposableEffect(lifecycleOwner, viewModel, trackingViewModel) {
        val setVisible = { visible: Boolean ->
            viewModel.setVisible(visible)
            trackingViewModel.setVisible(visible)
        }
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> setVisible(true)
                Lifecycle.Event.ON_STOP -> setVisible(false)
                else -> Unit
            }
        }
        if (lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
            setVisible(true)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            setVisible(false)
        }
    }

    val order = state.order
    if (order != null && order.showsTracking) {
        OrderTrackingContent(
            order = order,
            state = tracking,
            motion = trackingViewModel.motion,
            steadyClockMs = trackingViewModel.steadyClockMs,
            town = town,
            notice = state.error?.let { OrderCopy.mapApiError(resources, it, order.paymentState.hasMoneyMoved).title }
                ?: state.infoNotice?.let { OrderCopy.noticeText(resources, it) },
            isCancelling = state.isSubmittingCommand,
            onBack = onBack,
            onRequestCancel = viewModel::onRequestCancel,
            modifier = modifier,
        )
        if (state.showCancelDialog) {
            CancelOrderDialog(
                moneyNotice = OrderCopy.cancelMoneyNotice(resources, order),
                onConfirm = viewModel::onConfirmCancel,
                onDismiss = viewModel::onDismissCancelDialog,
            )
        }
        return
    }

    OrderDetailContent(
        state = state,
        onBack = onBack,
        onRefresh = viewModel::refreshNow,
        onAnswerChanged = viewModel::onAnswerInputChanged,
        onSubmitAnswer = viewModel::onSubmitClarificationAnswer,
        onApprovePrice = viewModel::onApprovePrice,
        onRequestCancel = viewModel::onRequestCancel,
        onDismissCancelDialog = viewModel::onDismissCancelDialog,
        onConfirmCancel = viewModel::onConfirmCancel,
        onOrderAgain = onOrderAgain,
        rating = RatingActions(viewModel::onRatingStars, viewModel::onRatingTag, viewModel::onSendRating),
        modifier = modifier,
        onRequestRejectPrice = viewModel::onRequestRejectPrice,
        onDismissRejectPrice = viewModel::onDismissRejectPrice,
        onConfirmRejectPrice = viewModel::onConfirmRejectPrice,
    )
}

/** A price that waits for the customer's answer comes before the map. */
private val OrderDetail.showsTracking: Boolean
    get() = state.hasCourierOnMap && state != OrderState.PRICE_PENDING

/**
 * An order before a courier is on the map (design/v6 order-review, order-price): the yellow field with a scene for the
 * state, one question, one action; the facts are folded (order_detail_details).
 */
@Composable
fun OrderDetailContent(
    state: OrderDetailUiState,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onAnswerChanged: (String) -> Unit,
    onSubmitAnswer: () -> Unit,
    onApprovePrice: () -> Unit,
    onRequestCancel: () -> Unit,
    onDismissCancelDialog: () -> Unit,
    onConfirmCancel: () -> Unit,
    onOrderAgain: (OrderDetail) -> Unit,
    modifier: Modifier = Modifier,
    rating: RatingActions? = null,
    onRequestRejectPrice: () -> Unit = {},
    onDismissRejectPrice: () -> Unit = {},
    onConfirmRejectPrice: () -> Unit = {},
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val order = state.order

    if (order == null) {
        Column(
            modifier = modifier
                .fillMaxSize()
                .background(colors.bg)
                .navigationBarsPadding()
                .testTag("order_detail_root"),
        ) {
            MinyaTopBar(
                title = stringResource(R.string.order_detail_title),
                onBack = onBack,
                backButtonModifier = Modifier.testTag("order_detail_back_button"),
            )
            if (state.isLoading || state.error == null) {
                Box(Modifier.weight(1f).fillMaxWidth().padding(MinyaSpacing.s24), contentAlignment = Alignment.Center) {
                    RiderLoader(label = stringResource(R.string.order_detail_loading), modifier = Modifier.riseIn())
                }
            } else {
                Column(
                    modifier = Modifier.weight(1f).fillMaxWidth().padding(MinyaSpacing.screenMargin),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
                ) {
                    val msg = OrderCopy.mapApiError(resources, state.error)
                    StatusMessageBanner(
                        tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                        title = msg.title,
                        body = msg.body,
                        modifier = Modifier.testTag("order_detail_error_banner"),
                    )
                    PrimaryButton(
                        text = stringResource(R.string.order_retry),
                        onClick = onRefresh,
                        modifier = Modifier.testTag("order_detail_retry_button"),
                    )
                }
            }
        }
        return
    }

    val presentation = OrderCopy.statePresentation(resources, order)
    val canAnswer = OrderAction.ANSWER_CLARIFICATION in order.allowedActions
    val canApprovePrice = OrderAction.APPROVE_PRICE in order.allowedActions
    val canCancel = OrderAction.CANCEL in order.allowedActions
    val canRejectPrice = OrderAction.REJECT_PRICE in order.allowedActions
    val quoted = order.quotedPricePiastres
    val isPriceDecision = order.state == OrderState.PRICE_PENDING && quoted != null && canApprovePrice
    val asking = order.needsClarification && !order.question.isNullOrBlank()
    // Under review or waiting for a courier: the steps ahead and the whole order, open (design/v7 review7).
    val beforeCourier = !asking && order.state in setOf(OrderState.SUBMITTED, OrderState.IN_REVIEW, OrderState.APPROVED, OrderState.OFFERED)
    var detailsOpen by rememberSaveable(order.id) { mutableStateOf(false) }

    // News about the order stands at the top, so go there when it changes.
    val scroll = rememberScrollState()
    LaunchedEffect(order.state, order.needsClarification) { scroll.animateScrollTo(0) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .imePadding()
            .testTag("order_detail_root"),
    ) {
        Column(Modifier.weight(1f).verticalScroll(scroll)) {
            SetupField(
                modifier = Modifier.testTag("order_state_hero_${order.state.wireValue}"),
                leading = {
                    SetupSkip(
                        text = "→ " + stringResource(R.string.order_request_back),
                        onClick = onBack,
                        modifier = Modifier.testTag("order_detail_back_button"),
                    )
                },
                trailing = {
                    if (beforeCourier) {
                        SentSince(order.createdAt)
                    } else {
                        Text(
                            presentation.badge,
                            style = MinyaTheme.typography.secondary,
                            color = MinyaTheme.colors.ink2,
                            maxLines = 1,
                        )
                    }
                },
                sceneHeight = 170.dp,
            ) {
                StateScene(order, isPriceDecision)
            }

            Column(
                Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                if (state.infoNotice != null) {
                    Text(
                        text = OrderCopy.noticeText(resources, state.infoNotice),
                        style = MinyaTheme.typography.bodyBold,
                        color = colors.tealDark,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(MinyaRadii.card))
                            .background(colors.tealSoft)
                            .padding(MinyaSpacing.s16)
                            .testTag("order_detail_conflict_notice"),
                    )
                }
                if (state.error != null) {
                    val msg = OrderCopy.mapApiError(resources, state.error, moneyMoved = order.paymentState.hasMoneyMoved)
                    StatusMessageBanner(
                        tone = if (msg.isOffline) MessageTone.OFFLINE else MessageTone.ERROR,
                        title = msg.title,
                        body = msg.body,
                        modifier = Modifier.testTag("order_detail_inline_error"),
                    )
                    SecondaryButton(
                        text = stringResource(R.string.order_detail_refresh),
                        onClick = onRefresh,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                // One question.
                Column(Modifier.riseIn(0), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
                    Text(
                        presentation.title,
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                        modifier = Modifier.semantics { heading() },
                    )
                    if (!isPriceDecision) {
                        Text(presentation.subtitle, style = MinyaTheme.typography.body, color = colors.ink2)
                    }
                }

                when {
                    asking -> Column(
                        Modifier.riseIn(1).testTag("clarification_card"),
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                    ) {
                        Text(
                            text = order.question.orEmpty(),
                            style = MinyaTheme.typography.titleButton,
                            color = colors.ink,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(MinyaRadii.card))
                                .background(colors.surface)
                                .padding(MinyaSpacing.s16),
                        )
                        if (canAnswer) {
                            MinyaMultilineTextField(
                                value = state.answerInput,
                                onValueChange = onAnswerChanged,
                                placeholder = stringResource(R.string.order_detail_clarification_placeholder),
                                maxChars = MoneyFormatter.MAX_ANSWER_LENGTH,
                                minHeight = 112.dp,
                                enabled = !state.isSubmittingCommand,
                                inputModifier = Modifier.testTag("clarification_answer_input"),
                            )
                        }
                    }

                    isPriceDecision -> Column(
                        Modifier.riseIn(1),
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                    ) {
                        Row(Modifier.fillMaxWidth().testTag("price_approval_card"), horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
                            PriceBox(stringResource(R.string.order_detail_shop_price), MoneyFormatter.formatEgp(quoted), Modifier.weight(1f))
                        }
                        val courier = order.courierName?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_courier_default_name)
                        Text(
                            if (order.cancelCostsFee) {
                                stringResource(R.string.order_detail_price_wait_fee, courier, MoneyFormatter.formatEgp(order.deliveryFeePiastres))
                            } else {
                                stringResource(R.string.order_detail_price_wait, courier)
                            },
                            style = MinyaTheme.typography.secondary,
                            color = colors.ink2,
                        )
                    }

                    beforeCourier -> Column(Modifier.riseIn(1), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16)) {
                        OrderSteps(current = if (order.state == OrderState.APPROVED || order.state == OrderState.OFFERED) 2 else 1)
                        ReviewOrderCard(order)
                    }

                    order.state == OrderState.DELIVERED -> Text(
                        text = MoneyFormatter.formatEgp(order.displayTotalPiastres),
                        style = MinyaTheme.typography.largeNumber,
                        color = colors.ink,
                        modifier = Modifier.riseIn(1).testTag("delivered_total"),
                    )

                    else -> Row(
                        Modifier
                            .fillMaxWidth()
                            .riseIn(1)
                            .clip(RoundedCornerShape(MinyaRadii.card))
                            .background(colors.paper)
                            .padding(MinyaSpacing.s16),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                    ) {
                        SpotIllustration(Spot.BAG, size = 52.dp)
                        Column(Modifier.weight(1f)) {
                            Text(order.requestText, style = MinyaTheme.typography.body, color = colors.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                OrderCopy.paymentMethodLabel(resources, order.paymentMethod),
                                style = MinyaTheme.typography.secondaryTabular,
                                color = colors.ink2,
                            )
                        }
                    }
                }

                order.fine?.let { FineCard(it) }

                if (rating != null && order.state == OrderState.DELIVERED && state.ratingKnown) {
                    RatingCard(state, rating)
                }

                // The facts, folded (open already while under review).
                if (!beforeCourier) Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp)
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .background(colors.paper)
                        .clickable(role = Role.Button) { detailsOpen = !detailsOpen }
                        .padding(horizontal = MinyaSpacing.s16)
                        .testTag("order_detail_details_toggle"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(stringResource(R.string.order_detail_details), style = MinyaTheme.typography.bodyBold, color = colors.ink, modifier = Modifier.weight(1f))
                    Text(if (detailsOpen) "⌃" else "⌄", style = MinyaTheme.typography.titleButton, color = colors.ink2)
                }
                if (detailsOpen && !beforeCourier) {
                    OrderFacts(order)
                }
            }
        }

        // One action at the bottom, driven strictly by the server's allowed actions.
        HorizontalDivider(color = colors.divider)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
        ) {
            when {
                asking && canAnswer -> PrimaryButton(
                    text = stringResource(if (state.isSubmittingCommand) R.string.order_detail_sending else R.string.order_detail_send_reply),
                    onClick = onSubmitAnswer,
                    enabled = state.answerInput.trim().isNotEmpty() && !state.isSubmittingCommand,
                    loading = state.isSubmittingCommand,
                    modifier = Modifier.fillMaxWidth().testTag("clarification_submit_button"),
                )

                isPriceDecision -> {
                    PrimaryButton(
                        text = if (state.isSubmittingCommand) {
                            stringResource(R.string.order_detail_confirming)
                        } else {
                            stringResource(R.string.order_detail_approve_amount, MoneyFormatter.formatEgp(quoted))
                        },
                        onClick = onApprovePrice,
                        enabled = !state.isSubmittingCommand,
                        loading = state.isSubmittingCommand,
                        modifier = Modifier.fillMaxWidth().testTag("price_approve_button"),
                    )
                    if (canRejectPrice || canCancel) {
                        SecondaryButton(
                            text = stringResource(R.string.order_detail_refuse_price),
                            // An older server knows no reject_price: refusing is then a cancel.
                            onClick = if (canRejectPrice) onRequestRejectPrice else onRequestCancel,
                            enabled = !state.isSubmittingCommand,
                            destructive = true,
                            modifier = Modifier.fillMaxWidth().testTag("price_refuse_button"),
                        )
                    }
                }

                order.state.isTerminal -> PrimaryButton(
                    text = stringResource(R.string.order_again),
                    onClick = { onOrderAgain(order) },
                    modifier = Modifier.fillMaxWidth().testTag("order_detail_reorder_button"),
                )
            }
            if (canCancel && !isPriceDecision) {
                // Quiet: the red is kept for the confirmation.
                Box(
                    Modifier.fillMaxWidth().heightIn(min = MinyaSpacing.minTouchTarget).clickable(role = Role.Button, onClick = onRequestCancel).testTag("order_cancel_button"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        stringResource(
                            if (beforeCourier && !order.paymentState.hasMoneyMoved) R.string.order_detail_cancel_free else R.string.order_detail_cancel,
                        ),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )
                }
            }
        }
    }

    if (state.showCancelDialog) {
        CancelOrderDialog(
            moneyNotice = OrderCopy.cancelMoneyNotice(resources, order),
            onConfirm = onConfirmCancel,
            onDismiss = onDismissCancelDialog,
        )
    }
    if (state.showRejectPriceDialog) {
        RejectPriceSheet(
            moneyNotice = if (order.cancelCostsFee) {
                stringResource(R.string.order_reject_price_fee, MoneyFormatter.formatEgp(order.deliveryFeePiastres))
            } else {
                stringResource(R.string.order_reject_price_free)
            },
            onConfirm = onConfirmRejectPrice,
            onDismiss = onDismissRejectPrice,
        )
    }
}

/** «مش موافق»: refusing the price ends the order, so it is asked once more, with what it costs. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RejectPriceSheet(moneyNotice: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val colors = MinyaTheme.colors
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.s24)
                .testTag("reject_price_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Text(stringResource(R.string.order_reject_price_title), style = MinyaTheme.typography.screenQuestion, color = colors.ink)
            Text(moneyNotice, style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.testTag("reject_price_notice"))
            SecondaryButton(
                text = stringResource(R.string.order_reject_price_confirm),
                onClick = onConfirm,
                destructive = true,
                modifier = Modifier.fillMaxWidth().testTag("reject_price_confirm"),
            )
            SecondaryButton(
                text = stringResource(R.string.order_reject_price_back),
                onClick = onDismiss,
                modifier = Modifier.fillMaxWidth().testTag("reject_price_back"),
            )
        }
    }
}

/** The cancel fine on this order: the amount, and whether it is still owed. */
@Composable
private fun FineCard(fine: OrderFine) {
    val colors = MinyaTheme.colors
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.paper)
            .padding(MinyaSpacing.s16)
            .testTag("order_fine"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
    ) {
        Text(
            stringResource(R.string.order_fine_title, MoneyFormatter.formatEgp(fine.amountPiastres)),
            style = MinyaTheme.typography.titleButton,
            color = colors.ink,
        )
        Text(
            stringResource(
                when (fine.status) {
                    FineStatus.DUE -> R.string.order_fine_due
                    FineStatus.PAID -> R.string.order_fine_paid
                    FineStatus.FORGIVEN -> R.string.order_fine_forgiven
                },
            ),
            style = MinyaTheme.typography.body,
            color = if (fine.isDue) colors.red else colors.ink2,
        )
    }
}

/** The state as a scene on the road: the clipboard under review, the phone asking, the rider off to the shop, the receipt. */
@Composable
private fun BoxScope.StateScene(order: OrderDetail, isPriceDecision: Boolean) {
    when {
        isPriceDecision -> {
            SceneReceipt(
                price = MoneyFormatter.formatEgp(order.quotedPricePiastres ?: 0L),
                over = false,
                modifier = Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 110.dp, bottom = 26.dp),
            )
            SceneRoad(moving = false)
            SceneRider(1f)
        }
        order.needsClarification -> {
            ScenePhone(Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp))
            SceneRoad(moving = false)
        }
        order.state == OrderState.SUBMITTED || order.state == OrderState.IN_REVIEW -> {
            SceneClipboard(Modifier.align(Alignment.BottomCenter).padding(bottom = 26.dp), scanning = true)
            SceneRoad(moving = false)
        }
        order.state == OrderState.APPROVED || order.state == OrderState.OFFERED -> {
            SceneShop(open = true, modifier = Modifier.align(AbsoluteAlignment.BottomLeft).padding(start = 24.dp, bottom = 26.dp))
            SceneRoad()
            SceneRider(0.85f)
        }
        order.state == OrderState.DELIVERED -> {
            SceneHouse(Modifier.align(AbsoluteAlignment.BottomLeft).padding(start = 24.dp, bottom = 28.dp))
            SceneRoad(moving = false)
            SceneRider(0.6f)
        }
        else -> {
            SceneRoad(moving = false)
            SceneRider(0.5f)
        }
    }
}

/** The price the courier found, for the customer to answer. */
@Composable
private fun PriceBox(label: String, amount: String, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Column(
        modifier
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.paper)
            .padding(horizontal = 14.dp, vertical = MinyaSpacing.s12),
    ) {
        Text(label, style = MinyaTheme.typography.secondary, color = colors.ink2)
        Text(amount, style = MinyaTheme.typography.titleButton.copy(fontFeatureSettings = "tnum"), color = colors.ink)
    }
}

/** Everything about the order, opened from the folded details row. */
@Composable
private fun OrderFacts(order: OrderDetail) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16)) {
        if (!order.courierName.isNullOrBlank()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.card))
                    .background(colors.paper)
                    .padding(MinyaSpacing.s16)
                    .testTag("order_courier_card"),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Text(stringResource(R.string.order_courier_default_name), style = MinyaTheme.typography.secondary, color = colors.ink2)
                Text(order.courierName.orEmpty(), style = MinyaTheme.typography.titleButton, color = colors.ink)
                val courierPhone = order.courierPhone
                if (!courierPhone.isNullOrBlank()) {
                    Text("\u2066${PhoneRules.formatForDisplay(courierPhone)}\u2069", style = MinyaTheme.typography.tabularBody, color = colors.teal)
                }
            }
        }
        if (order.photos.isNotEmpty()) {
            OrderPhotosStrip(photos = order.photos)
        }
        val markers = buildList {
            order.purchasePoint?.let { add(MapPointMarker(point = it, kind = MapPinKind.SHOP, label = order.purchasePlaceText)) }
            order.addressPoint?.let { add(MapPointMarker(point = it, kind = MapPinKind.CUSTOMER, label = order.addressStreet)) }
        }
        if (markers.isNotEmpty()) {
            MinyaPointsMap(
                points = markers,
                closeUp = markers.size == 1,
                modifier = Modifier.fillMaxWidth().height(210.dp).clip(RoundedCornerShape(MinyaRadii.card)),
            )
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(MinyaRadii.card))
                .background(colors.paper)
                .padding(MinyaSpacing.s20),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            LabeledDetail(label = stringResource(R.string.order_detail_requested_label), value = order.requestText)
            LabeledDetail(
                label = stringResource(R.string.order_detail_purchase_place_label),
                value = order.purchasePlaceText?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_any_nearby_place),
            )
            LabeledDetail(
                label = stringResource(R.string.order_delivery_address_title),
                value = listOfNotNull(order.addressStreet.takeIf { it.isNotBlank() }, order.addressLandmark?.takeIf { it.isNotBlank() }).joinToString(" · "),
            )
            FactRow(stringResource(R.string.order_detail_delivery_fee), MoneyFormatter.formatEgp(order.deliveryFeePiastres))
            val amountDue = order.amountDuePiastres
            if (amountDue != null && !order.state.isTerminal) {
                FactRow(stringResource(R.string.order_detail_amount_due), MoneyFormatter.formatEgp(amountDue), emphasize = true)
            }
            FactRow(stringResource(R.string.order_detail_payment_method), OrderCopy.paymentMethodLabel(resources, order.paymentMethod))
            FactRow(stringResource(R.string.order_detail_title), OrderCopy.orderCode(resources, order.id))
        }
    }
}

@Composable
private fun CancelOrderDialog(
    moneyNotice: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = MinyaTheme.colors
    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(MinyaRadii.card))
                .background(colors.surface)
                .padding(MinyaSpacing.s20)
                .testTag("cancel_confirm_dialog"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            Text(
                text = stringResource(R.string.order_detail_cancel_dialog_title),
                style = MinyaTheme.typography.titleButton,
                color = colors.ink,
            )
            Text(
                text = moneyNotice,
                style = MinyaTheme.typography.body,
                color = colors.ink2,
            )
            SecondaryButton(
                text = stringResource(R.string.order_detail_cancel_dialog_confirm),
                onClick = onConfirm,
                destructive = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("cancel_confirm_yes_button"),
            )
            SecondaryButton(
                text = stringResource(R.string.order_detail_cancel_dialog_back),
                onClick = onDismiss,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("cancel_confirm_no_button"),
            )
        }
    }
}

@Composable
private fun LabeledDetail(label: String, value: String) {
    val colors = MinyaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
        Text(
            text = label,
            style = MinyaTheme.typography.secondary,
            color = colors.ink2,
        )
        Text(
            text = value,
            style = MinyaTheme.typography.bodyBold,
            color = colors.ink,
        )
    }
}

@Composable
private fun FactRow(
    label: String,
    value: String,
    highlightRed: Boolean = false,
    emphasize: Boolean = false,
) {
    val colors = MinyaTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            style = if (emphasize) MinyaTheme.typography.titleButton else MinyaTheme.typography.body,
            color = if (highlightRed) colors.red else colors.ink2,
            modifier = Modifier.weight(1f),
        )
        Text(
            text = value,
            style = if (emphasize) MinyaTheme.typography.titleButton else MinyaTheme.typography.tabularBody,
            color = if (highlightRed) colors.red else colors.ink,
        )
    }
}

@Composable
private fun OrderPhotosStrip(photos: List<OrderPhoto>) {
    val colors = MinyaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        Text(
            text = stringResource(R.string.order_detail_attached_photos),
            style = MinyaTheme.typography.secondary,
            color = colors.ink2,
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            items(photos, key = { it.url }) { photo ->
                RemoteOrderPhotoThumbnail(url = photo.url)
            }
        }
    }
}

@Composable
private fun RemoteOrderPhotoThumbnail(url: String) {
    val colors = MinyaTheme.colors
    var bitmap by remember(url) { mutableStateOf<ImageBitmap?>(null) }

    LaunchedEffect(url) {
        bitmap = withContext(Dispatchers.IO) {
            runCatching {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8_000
                    readTimeout = 8_000
                }
                try {
                    if (conn.responseCode in 200..299) {
                        conn.inputStream.use { BitmapFactory.decodeStream(it)?.asImageBitmap() }
                    } else {
                        null
                    }
                } finally {
                    conn.disconnect()
                }
            }.getOrNull()
        }
    }

    Box(
        modifier = Modifier
            .size(96.dp)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.paper),
        contentAlignment = Alignment.Center,
    ) {
        val loaded = bitmap
        if (loaded != null) {
            Image(
                bitmap = loaded,
                contentDescription = stringResource(R.string.order_detail_photo_cd),
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text(
                text = stringResource(R.string.order_photo_fallback),
                style = MinyaTheme.typography.secondary,
                color = colors.ink2,
            )
        }
    }
}

/** How long ago the order was sent, on the yellow, counted from the server's time and updated every half minute; a dot breathes beside it. */
@Composable
private fun SentSince(createdAt: String) {
    val colors = MinyaTheme.colors
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(createdAt) {
        while (true) {
            delay(30_000L)
            now = System.currentTimeMillis()
        }
    }
    val minutes = OrderCopy.minutesSince(createdAt, now)
    val time = rememberArabicTime()
    val text = when {
        minutes == null || minutes < 1L -> stringResource(R.string.order_detail_since_now)
        minutes < 60L -> stringResource(R.string.order_detail_since_ago, time.minutes(minutes))
        else -> stringResource(R.string.order_detail_since_time, ArabicTime.parseIso(createdAt)?.let(time::clock).orEmpty())
    }
    val still = MinyaTheme.reducedMotion
    val pulse = rememberInfiniteTransition(label = "since")
    val dot by pulse.animateFloat(
        initialValue = 1f,
        targetValue = if (still) 1f else 0.25f,
        animationSpec = infiniteRepeatable(tween(700), RepeatMode.Reverse),
        label = "since_dot",
    )
    Row(
        Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(colors.yellowPress)
            .padding(horizontal = MinyaSpacing.s12, vertical = 6.dp)
            .testTag("order_sent_since"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Box(Modifier.size(8.dp).graphicsLayer { alpha = dot }.clip(CircleShape).background(colors.teal))
        Text(text, style = MinyaTheme.typography.secondary.copy(fontWeight = FontWeight.SemiBold), color = colors.ink, maxLines = 1)
    }
}

/**
 * The four steps of an order as a thin bar: the ones done and the current one in teal, the rest grey, and the current
 * step in words under it. [current] is 0-based.
 */
@Composable
private fun OrderSteps(current: Int) {
    val colors = MinyaTheme.colors
    val steps = listOf(
        stringResource(R.string.order_step_received),
        stringResource(R.string.order_step_review),
        stringResource(R.string.order_step_courier),
        stringResource(R.string.order_step_deliver),
    )
    val cd = stringResource(R.string.order_steps_cd, current + 1, steps.size, steps[current])
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = cd }.testTag("order_steps"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
            steps.indices.forEach { i ->
                Box(Modifier.weight(1f).height(6.dp).clip(RoundedCornerShape(3.dp)).background(if (i <= current) colors.teal else colors.paperPress))
            }
        }
        Text(steps[current], style = MinyaTheme.typography.bodyBold, color = colors.ink)
    }
}

/** The whole request on one card: what, the photos, from where, the money, to where, and the code to read on the phone. */
@Composable
private fun ReviewOrderCard(order: OrderDetail) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.surface)
            .padding(MinyaSpacing.s16)
            .testTag("review_order_card"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            SpotIllustration(Spot.BAG, size = 44.dp)
            Column {
                Text(stringResource(R.string.order_detail_your_order), style = MinyaTheme.typography.bodyBold, color = colors.ink)
                Text(
                    order.purchasePlaceText?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_any_nearby_place),
                    style = MinyaTheme.typography.secondary,
                    color = colors.ink2,
                )
            }
        }
        Text(order.requestText, style = MinyaTheme.typography.body, color = colors.ink)
        if (order.photos.isNotEmpty()) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
                items(order.photos, key = { it.url }) { photo -> RemoteOrderPhotoThumbnail(url = photo.url) }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            FactRow(stringResource(R.string.order_detail_payment_method), OrderCopy.paymentMethodLabel(resources, order.paymentMethod))
            FactRow(stringResource(R.string.order_detail_delivery_fee), MoneyFormatter.formatEgp(order.deliveryFeePiastres))
            FactRow(
                stringResource(R.string.order_detail_to),
                listOfNotNull(order.addressStreet.takeIf { it.isNotBlank() }, order.addressLandmark?.takeIf { it.isNotBlank() }).joinToString(" · "),
            )
            FactRow(stringResource(R.string.order_detail_title), OrderCopy.orderCode(resources, order.id))
        }
    }
}