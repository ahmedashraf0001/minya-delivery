package com.minyadelivery.feature.courier

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.components.riseIn
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import com.minyadelivery.core.designsystem.components.minyaScreenTransition
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.OnYellow
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.minyadelivery.core.media.PhotoProcessor
import com.minyadelivery.core.designsystem.components.FloatingMapControl
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.RiderIllustration
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.map.LiveTripMap
import com.minyadelivery.core.map.LiveTripMapState
import com.minyadelivery.core.map.LiveTripScene
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MapPointMarker
import java.io.File
import kotlinx.coroutines.launch

/**
 * The courier on shift. [offShift] draws the screen before the shift starts, with the button that starts it.
 */
@Composable
fun CourierWorkScreen(
    viewModel: CourierWorkViewModel,
    town: BundledTown,
    offShift: @Composable (starting: Boolean, notice: String?, onStart: () -> Unit) -> Unit,
    modifier: Modifier = Modifier,
    /** The office's number for the problem link; without it the link is not shown. */
    adminPhone: String? = null,
) {
    CompositionLocalProvider(LocalAdminPhone provides adminPhone) { WorkStages(viewModel, town, offShift, modifier) }
}

private val LocalAdminPhone = staticCompositionLocalOf<String?> { null }

@Composable
private fun WorkStages(
    viewModel: CourierWorkViewModel,
    town: BundledTown,
    offShift: @Composable (starting: Boolean, notice: String?, onStart: () -> Unit) -> Unit,
    modifier: Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val notice = state.notice?.let { noticeText(it) }
    val stage = when {
        state.shift == ShiftState.OFF || state.shift == ShiftState.STARTING -> WorkStage.OFF
        state.offer != null -> WorkStage.OFFER
        else -> WorkStage.MAP
    }
    val reducedMotion = MinyaTheme.reducedMotion
    // Kept after the offer is answered, so the card can drop away instead of vanishing.
    var lastOffer by remember { mutableStateOf(state.offer) }
    state.offer?.let { lastOffer = it }
    AnimatedContent(
        targetState = stage,
        transitionSpec = {
            when {
                reducedMotion -> fadeIn(tween(0)) togetherWith fadeOut(tween(0))
                // An offer rises from the bottom like a card dealt to the courier, and drops away when answered.
                targetState == WorkStage.OFFER ->
                    (slideInVertically(spring(dampingRatio = 0.82f, stiffness = Spring.StiffnessMediumLow)) { it } + fadeIn(tween(160))) togetherWith
                        fadeOut(tween(MinyaMotion.durationLargeMs))
                initialState == WorkStage.OFFER ->
                    fadeIn(tween(MinyaMotion.durationLargeMs)) togetherWith
                        (slideOutVertically(tween(MinyaMotion.durationLargeMs, easing = MinyaMotion.exitEasing)) { it / 2 } + fadeOut(tween(MinyaMotion.durationLargeMs)))
                else -> minyaScreenTransition(forward = targetState.ordinal > initialState.ordinal, reducedMotion = false)
            }
        },
        label = "courier_stage",
    ) { shown ->
        when (shown) {
            WorkStage.OFF -> offShift(state.shift == ShiftState.STARTING, notice, viewModel::startShift)
            WorkStage.OFFER -> {
                val offer = state.offer ?: lastOffer
                if (offer != null) {
                    OfferContent(
                        offer = offer,
                        secondsLeft = state.secondsLeft,
                        sending = state.sending,
                        queued = state.queued,
                        notice = notice,
                        onAccept = viewModel::accept,
                        onDecline = viewModel::decline,
                        modifier = modifier,
                    )
                }
            }
            WorkStage.MAP -> MapContent(viewModel, state, town, notice, modifier)
        }
    }
}

private enum class WorkStage { OFF, MAP, OFFER }

@Composable
private fun noticeText(notice: CourierNotice): String = stringResource(
    when (notice) {
        CourierNotice.OFFLINE -> R.string.courier_notice_offline
        CourierNotice.OFFER_EXPIRED -> R.string.courier_notice_offer_expired
        CourierNotice.OFFER_TAKEN -> R.string.courier_notice_offer_taken
        CourierNotice.SHIFT_HAS_ORDER -> R.string.courier_notice_shift_has_order
        CourierNotice.INACTIVE -> R.string.courier_notice_inactive
        CourierNotice.RECEIPT_REQUIRED -> R.string.courier_notice_receipt_required
        CourierNotice.PHOTO_FAILED -> R.string.courier_notice_photo_failed
        CourierNotice.CHANGED_ON_SERVER -> R.string.courier_notice_changed
        CourierNotice.FAILED -> R.string.courier_notice_failed
    },
)

@Composable
private fun NoticeLine(text: String?, modifier: Modifier = Modifier) {
    if (text == null) return
    StatusMessageBanner(
        tone = MessageTone.ERROR,
        title = text,
        body = "",
        modifier = modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("courier_notice"),
    )
}

@Composable
fun OfferContent(
    offer: CourierOffer,
    secondsLeft: Int,
    sending: CourierAction?,
    queued: Boolean,
    notice: String?,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    var open by rememberSaveable(offer.orderId) { mutableStateOf(false) }
    val fee = MoneyFormatter.formatEgp(offer.deliveryFeePiastres)
    Column(modifier.fillMaxSize().background(colors.bg).testTag("courier_offer")) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(bottomStart = 32.dp, bottomEnd = 32.dp))
                .background(colors.yellow)
                .statusBarsPadding()
                .padding(horizontal = MinyaSpacing.s20, vertical = MinyaSpacing.s16),
        ) {
            OnYellow {
            @Suppress("NAME_SHADOWING") val colors = MinyaTheme.colors
            Row(verticalAlignment = Alignment.CenterVertically) {
                // Drains from the start edge as the seconds run out.
                Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(colors.yellowPress)) {
                    Box(
                        Modifier
                            .fillMaxWidth((secondsLeft / OFFER_SECONDS).coerceIn(0f, 1f))
                            .height(8.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(colors.ink),
                    )
                }
                Spacer(Modifier.width(MinyaSpacing.s12))
                Text(
                    stringResource(R.string.courier_offer_seconds, secondsLeft),
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.ink,
                    modifier = Modifier.testTag("offer_seconds"),
                )
            }
            Text(
                fee,
                style = MinyaTheme.typography.largeNumber,
                color = colors.ink,
                modifier = Modifier
                    .padding(top = MinyaSpacing.s16)
                    .semantics { contentDescription = "" }
                    .testTag("offer_fee"),
            )
            RiderIllustration(Modifier.align(Alignment.End).width(170.dp).padding(top = MinyaSpacing.s16))
        }
}

        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s16),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Card {
                Text(offer.zoneName, style = MinyaTheme.typography.bodyBold, color = colors.tealDark)
                Text(
                    offer.purchasePlaceText?.takeIf { it.isNotBlank() }
                        ?: stringResource(R.string.courier_place_unknown, offer.zoneName),
                    style = MinyaTheme.typography.screenQuestion,
                    color = colors.ink,
                )
            }
            Card(Modifier.clickable { open = !open }.testTag("offer_details_toggle")) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.courier_offer_details), style = MinyaTheme.typography.bodyBold, color = colors.ink, modifier = Modifier.weight(1f))
                    Text(if (open) "−" else "+", style = MinyaTheme.typography.bodyBold, color = colors.ink)
                }
            }
            if (open) {
                Card(background = colors.surface) {
                    DetailRow(stringResource(R.string.courier_detail_request), offer.requestText)
                    offer.addressStreet?.let { DetailRow(stringResource(R.string.courier_detail_delivery), it) }
                    DetailRow(
                        stringResource(R.string.courier_detail_budget),
                        stringResource(R.string.courier_budget_value, MoneyFormatter.formatEgp(offer.budgetPiastres), paymentText(offer.paymentMethod)),
                    )
                }
            }
            NoticeLine(notice)
        }

        Column(
            Modifier.padding(horizontal = MinyaSpacing.s16).navigationBarsPadding().padding(bottom = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            if (queued) QueuedLine()
            PrimaryButton(
                text = stringResource(R.string.courier_offer_accept),
                onClick = onAccept,
                enabled = CourierAction.ACCEPT_OFFER in offer.allowedActions && sending == null && !queued,
                loading = sending == CourierAction.ACCEPT_OFFER,
                modifier = Modifier.fillMaxWidth().testTag("offer_accept"),
            )
            SecondaryButton(
                text = stringResource(R.string.courier_offer_decline),
                onClick = onDecline,
                enabled = CourierAction.DECLINE_OFFER in offer.allowedActions && sending == null && !queued,
                destructive = true,
                modifier = Modifier.fillMaxWidth().testTag("offer_decline"),
            )
        }
    }
}

@Composable
private fun paymentText(method: PaymentMethod) =
    stringResource(if (method == PaymentMethod.CASH) R.string.courier_payment_cash else R.string.courier_payment_prepaid)

@Composable
private fun Card(
    modifier: Modifier = Modifier,
    background: androidx.compose.ui.graphics.Color = MinyaTheme.colors.paper,
    content: @Composable () -> Unit,
) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(background)
            .padding(MinyaSpacing.s20),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) { content() }
}

@Composable
private fun DetailRow(label: String, value: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s16)) {
        Text(label, style = MinyaTheme.typography.body, color = MinyaTheme.colors.ink2, modifier = Modifier.width(96.dp))
        Text(value, style = MinyaTheme.typography.bodyBold, color = MinyaTheme.colors.ink, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun QueuedLine() {
    Text(
        stringResource(R.string.courier_queued),
        style = MinyaTheme.typography.bodyBold,
        color = MinyaTheme.colors.ink2,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("courier_queued"),
    )
}

/** Waiting on shift, or carrying an order: the map with the courier, and a sheet with the one next step. */
@Composable
private fun MapContent(
    viewModel: CourierWorkViewModel,
    state: CourierWorkUiState,
    town: BundledTown,
    notice: String?,
    modifier: Modifier,
) {
    val mapState = remember { LiveTripMapState() }
    val density = LocalDensity.current
    var sheetHeight by remember { mutableStateOf(0.dp) }
    val order = state.order
    val you = stringResource(R.string.courier_you)
    val places = buildList {
        order?.purchasePoint?.takeIf { order.state in TO_SHOP }?.let { add(MapPointMarker(it, MapPinKind.SHOP, stringResource(R.string.courier_shop_label))) }
        order?.addressPoint?.let { add(MapPointMarker(it, MapPinKind.CUSTOMER, stringResource(R.string.courier_customer_label))) }
    }
    BoxWithConstraints(modifier.fillMaxSize()) {
        val topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
        LiveTripMap(
            scene = LiveTripScene(viewModel.motion, state.revision, you, state.trip, places),
            state = mapState,
            town = town,
            clockMs = viewModel.steadyClockMs,
            description = stringResource(R.string.courier_map_cd),
            coveredTop = topInset + 64.dp,
            coveredBottom = sheetHeight,
            modifier = Modifier.fillMaxSize(),
        )
        if (!mapState.isFollowing) {
            FloatingMapControl(
                text = stringResource(R.string.courier_follow),
                onClick = mapState::follow,
                modifier = Modifier.align(Alignment.TopEnd).padding(top = topInset + MinyaSpacing.s12, end = MinyaSpacing.s16).testTag("courier_follow"),
            )
        }
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .heightIn(max = maxHeight * 0.7f)
                .onSizeChanged { sheetHeight = with(density) { it.height.toDp() } }
                .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                .background(MinyaTheme.colors.surface)
                .navigationBarsPadding()
                // The price is typed here: the keyboard pushes the sheet up instead of covering it.
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(MinyaSpacing.s20)
                .testTag(if (order == null) "courier_waiting" else "courier_order"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            if (order == null) {
                WaitingSheet(state, viewModel::endShift)
            } else {
                OrderSheet(order, state, viewModel)
            }
            NoticeLine(notice)
        }
    }
}

@Composable
private fun WaitingSheet(state: CourierWorkUiState, onEnd: () -> Unit) {
    Text(stringResource(R.string.courier_waiting_title), style = MinyaTheme.typography.screenQuestion, color = MinyaTheme.colors.ink, modifier = Modifier.testTag("courier_waiting"))
    Text(stringResource(R.string.courier_waiting_body), style = MinyaTheme.typography.body, color = MinyaTheme.colors.ink2)
    SecondaryButton(
        text = stringResource(R.string.courier_shift_end),
        onClick = onEnd,
        enabled = state.shift == ShiftState.ON,
        modifier = Modifier.fillMaxWidth().testTag("courier_end_shift"),
    )
}

@Composable
private fun OrderSheet(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val colors = MinyaTheme.colors
    val context = LocalContext.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            stringResource(stateTitle(order.state)),
            style = MinyaTheme.typography.screenQuestion,
            color = colors.ink,
            modifier = Modifier.weight(1f).testTag("courier_state"),
        )
        state.minutesLeft?.takeIf { order.state in RIDING }?.let {
            Text(stringResource(R.string.courier_minutes, it), style = MinyaTheme.typography.bodyBold, color = colors.tealDark)
        }
    }
    Text(order.requestText, style = MinyaTheme.typography.body, color = colors.ink)
    order.purchasePlaceText?.takeIf { it.isNotBlank() && order.state in TO_SHOP }?.let {
        Text(it, style = MinyaTheme.typography.bodyBold, color = colors.tealDark)
    }
    if (order.state !in TO_SHOP) {
        Text(
            listOfNotNull(order.zoneName, order.addressStreet, order.addressLandmark).joinToString(" · "),
            style = MinyaTheme.typography.bodyBold,
            color = colors.tealDark,
        )
    }

    if (state.queued) QueuedLine()
    StepArea(order, state, viewModel)

    if (order.showsCustomer) {
        val phone = order.customerPhone!!
        SecondaryButton(
            text = order.customerName?.takeIf { it.isNotBlank() }?.let { stringResource(R.string.courier_call_customer, it) }
                ?: stringResource(R.string.courier_call_customer_plain),
            onClick = {
                try {
                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null)))
                } catch (_: ActivityNotFoundException) {
                    // No dialer on this device.
                }
            },
            modifier = Modifier.fillMaxWidth().testTag("courier_call"),
        )
        // A number reads left to right inside Arabic text.
        Text("\u2066${PhoneRules.formatForDisplay(phone)}\u2069", style = MinyaTheme.typography.body, color = colors.ink2)
    }
    LocalAdminPhone.current?.takeIf { it.isNotBlank() }?.let { office -> ProblemLink(office) }
}

@Composable
private fun StepArea(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val colors = MinyaTheme.colors
    val busy = state.sending != null || state.queued
    when (val step = stepOf(order)) {
        is CourierStep.Go -> PrimaryButton(
            text = stringResource(goText(step.action)),
            onClick = { viewModel.go(step.action) },
            enabled = !busy,
            loading = state.sending == step.action,
            modifier = Modifier.fillMaxWidth().testTag("courier_main"),
        )
        CourierStep.EnterPrice -> PriceEntry(order, busy, state.sending == CourierAction.ENTER_PRICE, viewModel::enterPrice)
        CourierStep.WaitForCustomer -> {
            Text(
                stringResource(R.string.courier_price_over, MoneyFormatter.formatEgp(order.budgetPiastres)),
                style = MinyaTheme.typography.body,
                color = colors.ink2,
            )
            PrimaryButton(
                text = stringResource(R.string.courier_wait_customer),
                onClick = {},
                enabled = false,
                modifier = Modifier.fillMaxWidth().testTag("courier_main"),
            )
            if (CourierAction.ENTER_PRICE in order.allowedActions) {
                PriceEntry(order, busy, state.sending == CourierAction.ENTER_PRICE, viewModel::enterPrice, again = true)
            }
        }
        CourierStep.Purchase -> {
            ReceiptPicker(state, viewModel)
            PrimaryButton(
                text = stringResource(R.string.courier_purchase),
                onClick = viewModel::purchase,
                enabled = !busy && state.receiptPath != null && !state.uploadingReceipt,
                loading = state.sending == CourierAction.MARK_PURCHASED,
                modifier = Modifier.fillMaxWidth().testTag("courier_main"),
            )
        }
        CourierStep.Deliver -> {
            val due = order.amountDuePiastres ?: 0
            Text(stringResource(R.string.courier_amount_due), style = MinyaTheme.typography.body, color = colors.ink2)
            Text(MoneyFormatter.formatEgp(due), style = MinyaTheme.typography.largeNumber, color = colors.ink, modifier = Modifier.testTag("courier_amount_due"))
            PrimaryButton(
                text = stringResource(R.string.courier_deliver, MoneyFormatter.formatEgp(due)),
                onClick = viewModel::deliver,
                enabled = !busy && order.amountDuePiastres != null,
                loading = state.sending == CourierAction.MARK_DELIVERED,
                modifier = Modifier.fillMaxWidth().testTag("courier_main"),
            )
        }
        CourierStep.Nothing -> Unit
    }
}

@Composable
private fun PriceEntry(order: CourierOrder, busy: Boolean, sending: Boolean, onEnter: (Long) -> Unit, again: Boolean = false) {
    var pounds by rememberSaveable(order.id, order.version) { mutableStateOf("") }
    val piastres = pounds.toLongOrNull()?.times(100)
    MinyaTextField(
        value = pounds,
        onValueChange = { text -> pounds = text.filter(Char::isDigit).take(6) },
        label = stringResource(R.string.courier_price_label),
        placeholder = stringResource(R.string.courier_price_hint),
        forceLtrInput = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        // The keyboard's done key records the price: the button may be under the keyboard.
        keyboardActions = KeyboardActions(onDone = { if (!busy) piastres?.let(onEnter) }),
        modifier = Modifier.fillMaxWidth(),
        inputModifier = Modifier.testTag("courier_price_input"),
    )
    if (piastres != null && piastres > order.budgetPiastres && !again) {
        Text(
            stringResource(R.string.courier_price_over, MoneyFormatter.formatEgp(order.budgetPiastres)),
            style = MinyaTheme.typography.body,
            color = MinyaTheme.colors.ink2,
        )
    }
    val button = @Composable { mod: Modifier ->
        if (again) {
            SecondaryButton(stringResource(R.string.courier_change_price), { piastres?.let(onEnter) }, mod, enabled = !busy && piastres != null)
        } else {
            PrimaryButton(stringResource(R.string.courier_enter_price), { piastres?.let(onEnter) }, mod, enabled = !busy && piastres != null, loading = sending)
        }
    }
    button(Modifier.fillMaxWidth().testTag(if (again) "courier_price_again" else "courier_main"))
}

@Composable
private fun ReceiptPicker(state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val context = LocalContext.current
    val appContext = context.applicationContext
    val scope = rememberCoroutineScope()
    var pendingCamera by rememberSaveable { mutableStateOf<String?>(null) }
    val read: (Uri, File?) -> Unit = { uri, temp ->
        scope.launch {
            PhotoProcessor.processUri(appContext, uri).onSuccess { attachment ->
                val file = File(attachment.localFilePath)
                viewModel.attachReceipt(file.readBytes())
                file.delete()
            }
            temp?.delete()
        }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val file = pendingCamera?.let(::File)
        pendingCamera = null
        if (saved && file != null && file.exists()) read(Uri.fromFile(file), file) else file?.delete()
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) read(uri, null)
    }
    when {
        state.uploadingReceipt -> Text(stringResource(R.string.courier_receipt_uploading), style = MinyaTheme.typography.body, color = MinyaTheme.colors.ink2)
        state.receiptPath != null -> Text(stringResource(R.string.courier_receipt_ready), style = MinyaTheme.typography.bodyBold, color = MinyaTheme.colors.tealDark, modifier = Modifier.testTag("courier_receipt_ready"))
    }
    SecondaryButton(
        text = stringResource(if (state.receiptPath == null) R.string.courier_receipt_add else R.string.courier_receipt_change),
        onClick = {
            val file = runCatching { PhotoProcessor.createTempCameraFile(context) }.getOrNull()
            val uri = file?.let {
                runCatching { androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", it) }.getOrNull()
            }
            if (file != null && uri != null) {
                pendingCamera = file.path
                camera.launch(uri)
            } else {
                // No camera file provider (a test build): pick from the gallery.
                gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
        },
        enabled = !state.uploadingReceipt,
        modifier = Modifier.fillMaxWidth().testTag("courier_receipt"),
    )
}

private fun stateTitle(state: OrderState) = when (state) {
    OrderState.ACCEPTED -> R.string.courier_state_accepted
    OrderState.AT_SOURCE -> R.string.courier_state_at_source
    OrderState.PRICE_PENDING -> R.string.courier_state_price_pending
    OrderState.PURCHASED -> R.string.courier_state_purchased
    OrderState.ON_THE_WAY -> R.string.courier_state_on_the_way
    else -> R.string.courier_state_arrived
}

private fun goText(action: CourierAction) = when (action) {
    CourierAction.ARRIVE_AT_SOURCE -> R.string.courier_go_arrive_at_source
    CourierAction.START_DELIVERY -> R.string.courier_go_start_delivery
    else -> R.string.courier_go_arrive_at_customer
}

private val TO_SHOP = setOf(OrderState.ACCEPTED, OrderState.AT_SOURCE, OrderState.PRICE_PENDING)

/** On the road: minutes make sense only here, not while at the shop or the door. */
private val RIDING = setOf(OrderState.ACCEPTED, OrderState.PURCHASED, OrderState.ON_THE_WAY)
private const val OFFER_SECONDS = 45f

/**
 * The problem link: a closed shop, a missing item, a customer who does not answer. The office decides what happens
 * (wait, another shop, cancel), so the sheet only explains that and calls the office.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProblemLink(office: String) {
    var open by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val colors = MinyaTheme.colors
    TextLinkButton(stringResource(R.string.courier_problem), { open = true }, Modifier.fillMaxWidth().testTag("courier_problem"))
    if (open) {
        ModalBottomSheet(
            onDismissRequest = { open = false },
            containerColor = colors.surface,
            scrimColor = colors.scrim,
        ) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin).padding(bottom = MinyaSpacing.s24),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Text(stringResource(R.string.courier_problem), style = MinyaTheme.typography.screenQuestion, color = colors.ink, modifier = Modifier.riseIn(0))
                Text(stringResource(R.string.courier_problem_body), style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.riseIn(1))
                PrimaryButton(
                    text = stringResource(R.string.courier_problem_call),
                    onClick = {
                        open = false
                        try {
                            context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", office, null)))
                        } catch (_: ActivityNotFoundException) {
                            // No dialer on this device.
                        }
                    },
                    modifier = Modifier.fillMaxWidth().riseIn(2).testTag("courier_problem_call"),
                )
            }
        }
    }
}
