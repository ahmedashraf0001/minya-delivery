package com.minyadelivery.feature.order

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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaMultilineTextField
import com.minyadelivery.core.designsystem.components.MinyaTopBar
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StateBadge
import com.minyadelivery.core.designsystem.components.StateBadgeTone
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderDetail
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
                moneyNotice = OrderCopy.cancelMoneyNotice(resources, order.paymentState),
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
    )
}

/** A price that waits for the customer's answer comes before the map. */
private val OrderDetail.showsTracking: Boolean
    get() = state.hasCourierOnMap && state != OrderState.PRICE_PENDING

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
) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    val order = state.order
    val shortCode = order?.let { OrderCopy.orderCode(resources, it.id) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .imePadding()
            .testTag("order_detail_root"),
    ) {
        MinyaTopBar(
            title = stringResource(R.string.order_detail_title),
            onBack = onBack,
            trailingText = shortCode,
            backButtonModifier = Modifier.testTag("order_detail_back_button"),
        )

        if (state.isLoading && order == null) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(MinyaSpacing.s24),
                contentAlignment = Alignment.Center,
            ) {
                RiderLoader(label = stringResource(R.string.order_detail_loading), modifier = Modifier.riseIn())
            }
            return
        }

        if (order == null && state.error != null) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(MinyaSpacing.screenMargin),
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
            return
        }

        if (order == null) return

        val presentation = OrderCopy.statePresentation(resources, order)
        val canAnswer = OrderAction.ANSWER_CLARIFICATION in order.allowedActions
        val canApprovePrice = OrderAction.APPROVE_PRICE in order.allowedActions
        val canCancel = OrderAction.CANCEL in order.allowedActions
        val isPriceDecision = order.state == OrderState.PRICE_PENDING && order.quotedPricePiastres != null && canApprovePrice

        // News about the order stands at the top, so go there when it changes.
        val scroll = rememberScrollState()
        LaunchedEffect(order.state, order.needsClarification) { scroll.animateScrollTo(0) }

        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(scroll)
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s8),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            if (state.infoNotice != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.tealSoft)
                        .padding(MinyaSpacing.s16)
                        .testTag("order_detail_conflict_notice"),
                ) {
                    Text(
                        text = OrderCopy.noticeText(resources, state.infoNotice),
                        style = MinyaTheme.typography.bodyBold,
                        color = colors.tealDark,
                    )
                }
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

            // Status hero surface (at most one yellow field per screen)
            val heroBg = when (presentation.tone) {
                StateBadgeTone.YELLOW -> colors.yellow
                StateBadgeTone.TEAL -> colors.tealSoft
                StateBadgeTone.RED -> colors.redSoft
                StateBadgeTone.PAPER -> colors.paper
            }
            // Text on the yellow hero stays dark in both themes.
            val onYellowHero = presentation.tone == StateBadgeTone.YELLOW
            val heroInk = if (onYellowHero) colors.onYellow else colors.ink
            val heroInk2 = if (onYellowHero) colors.onYellow2 else colors.ink2
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.card))
                    .background(heroBg)
                    .padding(MinyaSpacing.s20)
                    .testTag("order_state_hero_${order.state.wireValue}"),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                StateBadge(
                    label = presentation.badge,
                    tone = if (presentation.tone == StateBadgeTone.YELLOW) StateBadgeTone.PAPER else presentation.tone,
                )
                Text(
                    text = presentation.title,
                    style = MinyaTheme.typography.screenQuestion,
                    color = heroInk,
                )
                Text(
                    text = presentation.subtitle,
                    style = MinyaTheme.typography.body,
                    color = heroInk2,
                )
                if (order.state == OrderState.DELIVERED) {
                    Text(
                        text = MoneyFormatter.formatEgp(order.displayTotalPiastres),
                        style = MinyaTheme.typography.largeNumber,
                        color = heroInk,
                        modifier = Modifier.testTag("delivered_total"),
                    )
                }
            }

            if (rating != null && order.state == OrderState.DELIVERED && state.ratingKnown) {
                RatingCard(state, rating)
            }

            // Clarification question & reply (server-driven via needsClarification & allowed_actions)
            if (order.needsClarification && !order.question.isNullOrBlank()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.surface)
                        .padding(MinyaSpacing.s20)
                        .testTag("clarification_card"),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    Text(
                        text = stringResource(R.string.order_detail_clarification_header),
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink2,
                    )
                    Text(
                        text = order.question.orEmpty(),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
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
                        PrimaryButton(
                            text = stringResource(
                                if (state.isSubmittingCommand) {
                                    R.string.order_detail_sending
                                } else {
                                    R.string.order_detail_send_reply
                                },
                            ),
                            onClick = onSubmitAnswer,
                            enabled = state.answerInput.trim().isNotEmpty() && !state.isSubmittingCommand,
                            loading = state.isSubmittingCommand,
                            modifier = Modifier.testTag("clarification_submit_button"),
                        )
                    }
                }
            }

            // Price above budget decision (server-driven via quotedPricePiastres & allowed_actions)
            val quoted = order.quotedPricePiastres
            if (order.state == OrderState.PRICE_PENDING && quoted != null) {
                val diff = quoted - order.budgetPiastres
                val total = quoted + order.deliveryFeePiastres

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.card))
                        .background(colors.paper)
                        .padding(MinyaSpacing.s20)
                        .testTag("price_approval_card"),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    FactRow(
                        label = stringResource(R.string.order_detail_agreed_budget),
                        value = MoneyFormatter.formatEgp(order.budgetPiastres),
                    )
                    FactRow(
                        label = stringResource(R.string.order_detail_actual_price),
                        value = MoneyFormatter.formatEgp(quoted),
                    )
                    if (diff > 0L) {
                        FactRow(
                            label = stringResource(R.string.order_detail_price_diff),
                            value = MoneyFormatter.formatSignedDiffEgp(diff),
                            highlightRed = true,
                        )
                    }
                    FactRow(
                        label = stringResource(R.string.order_detail_delivery_fee),
                        value = MoneyFormatter.formatEgp(order.deliveryFeePiastres),
                    )
                    FactRow(
                        label = stringResource(R.string.order_detail_total_with_delivery),
                        value = MoneyFormatter.formatEgp(total),
                        emphasize = true,
                    )
                }

                if (canApprovePrice) {
                    PrimaryButton(
                        text = stringResource(
                            if (state.isSubmittingCommand) {
                                R.string.order_detail_confirming
                            } else {
                                R.string.order_detail_approve_price
                            },
                        ),
                        onClick = onApprovePrice,
                        enabled = !state.isSubmittingCommand,
                        loading = state.isSubmittingCommand,
                        modifier = Modifier.testTag("price_approve_button"),
                    )
                }
                if (canCancel) {
                    SecondaryButton(
                        text = stringResource(R.string.order_detail_refuse_price),
                        onClick = onRequestCancel,
                        enabled = !state.isSubmittingCommand,
                        destructive = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("price_refuse_button"),
                    )
                }
            }

            // Courier card (only when server provides courierName)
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
                    Text(
                        text = stringResource(R.string.order_courier_default_name),
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink2,
                    )
                    Text(
                        text = order.courierName.orEmpty(),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                    )
                    val courierPhone = order.courierPhone
                    if (!courierPhone.isNullOrBlank()) {
                        Text(
                            text = "\u2066${PhoneRules.formatForDisplay(courierPhone)}\u2069",
                            style = MinyaTheme.typography.tabularBody,
                            color = colors.teal,
                        )
                    }
                }
            }

            // Photos returned by server
            if (order.photos.isNotEmpty()) {
                OrderPhotosStrip(photos = order.photos)
            }

            // The town map when points are present
            val markers = buildList {
                order.purchasePoint?.let {
                    add(MapPointMarker(point = it, kind = MapPinKind.SHOP, label = order.purchasePlaceText))
                }
                order.addressPoint?.let {
                    add(MapPointMarker(point = it, kind = MapPinKind.CUSTOMER, label = order.addressStreet))
                }
            }
            if (markers.isNotEmpty()) {
                MinyaPointsMap(
                    points = markers,
                    closeUp = markers.size == 1,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(210.dp)
                        .clip(RoundedCornerShape(MinyaRadii.card)),
                )
            }

            // Order facts (warm paper block, generous spacing, no hairline tables)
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
                    value = order.purchasePlaceText?.takeIf { it.isNotBlank() }
                        ?: stringResource(R.string.order_any_nearby_place),
                )
                LabeledDetail(
                    label = stringResource(R.string.order_delivery_address_title),
                    value = listOfNotNull(
                        order.addressStreet.takeIf { it.isNotBlank() },
                        order.addressLandmark?.takeIf { it.isNotBlank() },
                    ).joinToString(" · "),
                )
                FactRow(
                    label = stringResource(R.string.order_detail_approx_budget),
                    value = MoneyFormatter.formatEgp(order.budgetPiastres),
                )
                FactRow(
                    label = stringResource(R.string.order_detail_delivery_fee),
                    value = MoneyFormatter.formatEgp(order.deliveryFeePiastres),
                )
                val amountDue = order.amountDuePiastres
                if (amountDue != null && !order.state.isTerminal) {
                    FactRow(
                        label = stringResource(R.string.order_detail_amount_due),
                        value = MoneyFormatter.formatEgp(amountDue),
                        emphasize = true,
                    )
                }
                FactRow(
                    label = stringResource(R.string.order_detail_payment_method),
                    value = OrderCopy.paymentMethodLabel(resources, order.paymentMethod),
                )
            }
        }

        // Bottom actions driven strictly by server allowed_actions / terminal state
        if ((canCancel && !isPriceDecision) || order.state.isTerminal) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                if (canCancel && !isPriceDecision) {
                    SecondaryButton(
                        text = stringResource(R.string.order_detail_cancel),
                        onClick = onRequestCancel,
                        enabled = !state.isSubmittingCommand,
                        destructive = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("order_cancel_button"),
                    )
                }
                if (order.state.isTerminal) {
                    PrimaryButton(
                        text = stringResource(R.string.order_again),
                        onClick = { onOrderAgain(order) },
                        modifier = Modifier.testTag("order_detail_reorder_button"),
                    )
                }
            }
        }
    }

    if (state.showCancelDialog && order != null) {
        CancelOrderDialog(
            moneyNotice = OrderCopy.cancelMoneyNotice(resources, order.paymentState),
            onConfirm = onConfirmCancel,
            onDismiss = onDismissCancelDialog,
        )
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
