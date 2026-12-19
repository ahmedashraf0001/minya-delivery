package com.minyadelivery.feature.courier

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
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.media.PhotoProcessor
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the card's links open: the sheets and pickers that live in the screen. */
internal class CardActions(
    val onProblem: () -> Unit,
    val onFarReason: () -> Unit,
    val onPhoneAnswer: () -> Unit,
    val onNoAnswer: () -> Unit,
)

private val CLOCK = SimpleDateFormat("HH:mm", Locale.US)

/** The one card under the map: the tracker, then what the step needs, then its one main action. */
@Composable
internal fun OrderCard(
    order: CourierOrder,
    state: CourierWorkUiState,
    viewModel: CourierWorkViewModel,
    actions: CardActions,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val busy = state.sending != null
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.betweenGroups)) {
        CardTop(state, viewModel)
        TrackerBar(trackerStopOf(order), state.pendingSteps)
        when (val step = stepOf(order)) {
            is CourierStep.Go -> when (step.action) {
                CourierAction.ARRIVE_AT_SOURCE -> DriveCard(order, state, viewModel, toShop = true, actions, busy)
                else -> DriveCard(order, state, viewModel, toShop = false, actions, busy)
            }
            CourierStep.EnterPrice -> PriceCard(order, state, viewModel, busy)
            CourierStep.WaitForCustomer -> WaitCard(order, state, actions)
            CourierStep.Purchase -> if (state.answerBanner != null) {
                ApprovedCard(order, state.answerBanner, viewModel)
            } else {
                PurchaseCard(order, state, viewModel, busy)
            }
            CourierStep.Deliver -> CollectCard(order, state, viewModel, busy)
            CourierStep.Nothing -> Text(
                stringResource(stateTitle(order.state)),
                style = MinyaTheme.typography.cardHeadline,
                color = colors.ink,
                modifier = Modifier.testTag("courier_state"),
            )
        }
        CardFooter(order, actions)
    }
}

/** The offline strip, the undo bar and any notice: short lines above the tracker. */
@Composable
internal fun CardTop(state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val notice = state.notice?.takeIf { it != CourierNotice.OFFLINE }?.let { noticeText(it) }
    val showsSomething = state.offline || state.pendingSteps > 0 || state.undo != null || notice != null || state.refusals.isNotEmpty()
    if (!showsSomething) return
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        state.refusals.forEach { RefusalCard(it, viewModel::dismissRefusal) }
        if (state.offline || state.queued) OfflineStrip(state.pendingSteps)
        state.undo?.let { UndoBar(it, viewModel::undo) }
        NoticeLine(notice)
    }
}

/** A step the courier gave offline was refused when the net came back: say what it was and that the order is as the office has it. */
@Composable
internal fun RefusalCard(action: CourierAction, onOk: () -> Unit) {
    val colors = MinyaTheme.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(MinyaRadii.card)).background(colors.redSoft).padding(MinyaSpacing.s16).testTag("courier_refusal"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
    ) {
        Text(stringResource(R.string.courier_refusal_title, stringResource(stepWord(action))), style = MinyaTheme.typography.cardHeadline, color = colors.red)
        Text(stringResource(R.string.courier_refusal_body), style = MinyaTheme.typography.cardBody, color = colors.ink)
        SecondaryButton(stringResource(R.string.courier_ok), onOk, Modifier.fillMaxWidth().testTag("courier_refusal_ok"))
    }
}

private fun stepWord(action: CourierAction) = when (action) {
    CourierAction.ARRIVE_AT_SOURCE -> R.string.courier_go_arrive_at_source
    CourierAction.ENTER_PRICE -> R.string.courier_enter_price
    CourierAction.MARK_PURCHASED -> R.string.courier_undo_purchased
    CourierAction.MARK_DELIVERED -> R.string.courier_undo_delivered
    CourierAction.ACCEPT_OFFER -> R.string.courier_undo_accept
    else -> R.string.courier_undo_arrived
}

/** Call, WhatsApp and the problem link; the customer's details only while the server shows them. */
@Composable
private fun CardFooter(order: CourierOrder, actions: CardActions) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        TextLinkButton(stringResource(R.string.courier_problem), actions.onProblem, Modifier.testTag("courier_problem"))
        if (order.showsCustomer) {
            val phone = order.customerPhone!!
            val name = firstName(order)
            TextLinkButton(
                stringResource(R.string.courier_call_customer, name),
                { open(context, Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null))) },
                Modifier.testTag("courier_call"),
            )
        }
    }
}

private fun open(context: android.content.Context, intent: Intent) {
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // No dialer or WhatsApp on this device.
    }
}

@Composable
internal fun firstName(order: CourierOrder): String =
    order.customerName?.trim()?.substringBefore(' ')?.ifBlank { null } ?: stringResource(R.string.courier_customer_label)

private fun arrivalClock(atMs: Long): String = synchronized(CLOCK) { CLOCK.format(Date(atMs)) }

/** Driving: the arrival time big, the way left under it, and the arrival control for the stop. */
@Composable
private fun DriveCard(
    order: CourierOrder,
    state: CourierWorkUiState,
    viewModel: CourierWorkViewModel,
    toShop: Boolean,
    actions: CardActions,
    busy: Boolean,
) {
    val colors = MinyaTheme.colors
    val place = if (toShop) {
        order.purchasePlaceText?.takeIf { it.isNotBlank() } ?: stringResource(R.string.courier_shop_label)
    } else {
        listOf(firstName(order), order.zoneName).filter { it.isNotBlank() }.joinToString(" · ")
    }
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        val eta = state.eta
        if (eta != null) {
            Text(
                stringResource(R.string.courier_eta, arrivalClock(eta.arrivesAtMs), eta.minutes),
                style = MinyaTheme.typography.cardFigure,
                color = colors.ink,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("courier_eta"),
            )
            state.remainingM?.let {
                Text(stringResource(R.string.courier_way_left, distanceText(it), place), style = MinyaTheme.typography.cardBody, color = colors.ink2)
            }
        } else {
            Text(
                stringResource(if (toShop) R.string.courier_state_accepted else R.string.courier_state_on_the_way),
                style = MinyaTheme.typography.cardHeadline,
                color = colors.ink,
                modifier = Modifier.testTag("courier_state"),
            )
            Text(place, style = MinyaTheme.typography.cardBody, color = colors.ink2)
        }
    }
    val action = order.allowedActions.firstOrNull { it == CourierAction.ARRIVE_AT_SOURCE || it == CourierAction.ARRIVE_AT_CUSTOMER } ?: return
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        val locked = state.lockedBy
        when {
            toShop && locked != null -> {
                PrimaryButton(
                    stringResource(R.string.courier_locked_by, distanceText(locked)),
                    onClick = {},
                    enabled = false,
                    modifier = Modifier.fillMaxWidth().testTag("courier_main"),
                )
                TextLinkButton(stringResource(R.string.courier_cant_find), actions.onFarReason, Modifier.fillMaxWidth().testTag("courier_cant_find"))
            }
            state.nearStop -> SwipeToConfirm(
                stringResource(R.string.courier_swipe, stringResource(goText(action))),
                onConfirm = { viewModel.go(action) },
                enabled = !busy,
                modifier = Modifier.testTag("courier_main"),
            )
            else -> PrimaryButton(
                stringResource(goText(action)),
                onClick = { viewModel.go(action) },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("courier_main"),
            )
        }
    }
}

/** What the customer pays for the goods and the ride, as the pad shows it. */
@Composable
private fun totalLine(order: CourierOrder, goodsPiastres: Long): String =
    stringResource(R.string.courier_customer_pays, firstName(order), MoneyFormatter.formatEgp(goodsPiastres + order.deliveryFeePiastres))

@Composable
private fun breakdown(order: CourierOrder, goodsPiastres: Long): String =
    stringResource(R.string.courier_breakdown, pounds(goodsPiastres), pounds(order.deliveryFeePiastres))

/** Whole pounds without the currency, for «185 للمحل + 30 توصيل». */
private fun pounds(piastres: Long): String = MoneyFormatter.formatEgp(piastres).substringBeforeLast(' ')

/** The shop's price on our own number pad, and what the customer will pay in total. */
@Composable
private fun PriceCard(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel, busy: Boolean) {
    val colors = MinyaTheme.colors
    var digits by rememberSaveable(order.id, order.version) { mutableStateOf("") }
    val piastres = digits.toLongOrNull()?.times(100)
    val takePhoto = rememberPhotoTaker(viewModel::attachPrice)
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        Text(stringResource(R.string.courier_shop_price), style = MinyaTheme.typography.cardBody, color = colors.ink2)
        Text(
            MoneyFormatter.formatEgp((piastres ?: 0L)),
            style = MinyaTheme.typography.cardFigure,
            color = if (piastres == null) colors.ink2 else colors.ink,
            modifier = Modifier.testTag("courier_price_input"),
        )
        if (piastres != null) {
            Text(totalLine(order, piastres), style = MinyaTheme.typography.cardHeadline, color = colors.tealDark, modifier = Modifier.testTag("courier_total"))
            Text(breakdown(order, piastres), style = MinyaTheme.typography.cardBody, color = colors.ink2)
        }
    }
    NumberPad(
        onDigit = { d -> if (digits.length < MAX_PRICE_DIGITS && !(digits.isEmpty() && d == 0)) digits += d },
        onBackspace = { digits = digits.dropLast(1) },
    )
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        PrimaryButton(
            stringResource(R.string.courier_send_price, firstName(order)),
            onClick = { piastres?.let(viewModel::enterPrice) },
            enabled = !busy && piastres != null,
            loading = state.sending == CourierAction.ENTER_PRICE,
            modifier = Modifier.fillMaxWidth().testTag("courier_main"),
        )
        val shot = state.pricePhotoPath != null
        TextLinkButton(
            stringResource(if (shot) R.string.courier_price_photo_done else R.string.courier_price_photo),
            takePhoto,
            Modifier.fillMaxWidth().testTag("courier_price_photo"),
        )
    }
}

private const val MAX_PRICE_DIGITS = 5

/** The price went to the customer: a timer, the call, and the buying button that stays shut until they agree. */
@Composable
private fun WaitCard(order: CourierOrder, state: CourierWorkUiState, actions: CardActions) {
    val colors = MinyaTheme.colors
    val context = LocalContext.current
    val waited = state.priceWaitSeconds ?: 0
    val goods = order.quotedPricePiastres ?: 0L
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        Text(stringResource(R.string.courier_waiting_for, firstName(order)), style = MinyaTheme.typography.cardHeadline, color = colors.ink, modifier = Modifier.testTag("courier_state"))
        Text(stringResource(R.string.courier_price_sent, MoneyFormatter.formatEgp(goods + order.deliveryFeePiastres)), style = MinyaTheme.typography.cardBody, color = colors.ink2)
        Text(clockOf(waited), style = MinyaTheme.typography.cardFigure, color = colors.ink, modifier = Modifier.testTag("courier_wait_timer"))
    }
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        PrimaryButton(
            stringResource(R.string.courier_buy_locked, firstName(order)),
            onClick = {},
            enabled = false,
            modifier = Modifier.fillMaxWidth().testTag("courier_main"),
        )
        if (waited >= NO_ANSWER_AFTER_S) {
            SecondaryButton(stringResource(R.string.courier_no_answer), actions.onNoAnswer, Modifier.fillMaxWidth().testTag("courier_no_answer"), destructive = true)
        }
        if (order.showsCustomer) {
            val phone = order.customerPhone!!
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                TextLinkButton(stringResource(R.string.courier_call), { open(context, Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null))) })
                TextLinkButton(stringResource(R.string.courier_whatsapp), { open(context, Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/${phone.filter(Char::isDigit)}"))) })
                if (CourierAction.APPROVE_PRICE in order.allowedActions) {
                    TextLinkButton(stringResource(R.string.courier_price_phone_yes), actions.onPhoneAnswer, Modifier.testTag("courier_price_phone_yes"))
                }
            }
        }
    }
}

/** Five minutes: then «مبيردش» may give the order up (the server checks the time too). */
internal const val NO_ANSWER_AFTER_S = 300

internal fun clockOf(seconds: Int): String = String.format(Locale.US, "%02d:%02d", seconds / 60, seconds % 60)

/** The customer's «أيوه» in the app: shown with a sound until the courier presses «تمام». */
@Composable
private fun ApprovedCard(order: CourierOrder, amount: Long, viewModel: CourierWorkViewModel) {
    val colors = MinyaTheme.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(MinyaRadii.card)).background(colors.tealSoft).padding(MinyaSpacing.s16)
            .semantics { liveRegion = LiveRegionMode.Assertive }.testTag("courier_approved"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
    ) {
        Text(stringResource(R.string.courier_approved, firstName(order), MoneyFormatter.formatEgp(amount + order.deliveryFeePiastres)), style = MinyaTheme.typography.cardHeadline, color = colors.tealDark)
    }
    Text(order.requestText, style = MinyaTheme.typography.cardBody, color = colors.ink)
    PrimaryButton(stringResource(R.string.courier_ok), viewModel::ackAnswer, Modifier.fillMaxWidth().testTag("courier_main"))
}

/** Buying: the receipt's photo (or the goods' photo when there is no receipt) opens the swipe. */
@Composable
private fun PurchaseCard(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel, busy: Boolean) {
    val colors = MinyaTheme.colors
    val price = order.approvedPricePiastres ?: order.quotedPricePiastres ?: 0L
    val noReceipt = state.noReceipt
    val takeReceipt = rememberPhotoTaker(viewModel::attachReceipt)
    val takeGoods = rememberPhotoTaker(viewModel::attachGoods)
    val ready = if (noReceipt) state.goodsPath != null else state.receiptPath != null
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        Text(stringResource(R.string.courier_buy_and_pay, MoneyFormatter.formatEgp(price)), style = MinyaTheme.typography.cardHeadline, color = colors.ink, modifier = Modifier.testTag("courier_state"))
        Text(order.requestText, style = MinyaTheme.typography.cardBody, color = colors.ink2)
    }
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        PhotoTile(
            text = stringResource(
                when {
                    state.uploadingReceipt -> R.string.courier_photo_uploading
                    ready -> if (noReceipt) R.string.courier_goods_ready else R.string.courier_receipt_ready
                    noReceipt -> R.string.courier_goods_add
                    else -> R.string.courier_receipt_add
                },
            ),
            done = ready,
            enabled = !state.uploadingReceipt,
            onClick = if (noReceipt) takeGoods else takeReceipt,
        )
        if (!ready && !noReceipt) {
            TextLinkButton(
                stringResource(R.string.courier_problem_no_receipt),
                viewModel::noReceipt,
                Modifier.fillMaxWidth().testTag("courier_no_receipt"),
            )
        }
    }
    SwipeToConfirm(
        stringResource(R.string.courier_swipe, stringResource(R.string.courier_bought_for, MoneyFormatter.formatEgp(price))),
        onConfirm = viewModel::purchase,
        enabled = !busy && ready && !state.uploadingReceipt,
        modifier = Modifier.testTag("courier_main"),
    )
}

@Composable
private fun PhotoTile(text: String, done: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val colors = MinyaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = MinyaSpacing.primaryButtonHeight)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(if (done) colors.tealSoft else colors.paper)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16)
            .testTag("courier_receipt"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(text, style = MinyaTheme.typography.cardBodyStrong, color = if (done) colors.tealDark else colors.ink)
        Text(if (done) "✓" else "＋", style = MinyaTheme.typography.cardHeadline, color = if (done) colors.tealDark else colors.ink)
    }
}

/** At the customer: what to collect, and the swipe that hands over and records the money. */
@Composable
private fun CollectCard(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel, busy: Boolean) {
    val colors = MinyaTheme.colors
    val due = order.amountDuePiastres ?: 0L
    val goods = order.approvedPricePiastres ?: order.quotedPricePiastres ?: 0L
    Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        Text(stringResource(R.string.courier_collect, MoneyFormatter.formatEgp(due)), style = MinyaTheme.typography.cardFigure, color = colors.ink, modifier = Modifier.testTag("courier_amount_due"))
        Text(
            stringResource(R.string.courier_breakdown_collect, pounds(order.deliveryFeePiastres), pounds(goods)),
            style = MinyaTheme.typography.cardBody,
            color = colors.ink2,
        )
    }
    AbsentPanel(order, state, viewModel)
    SwipeToConfirm(
        stringResource(R.string.courier_swipe, stringResource(R.string.courier_undo_delivered)),
        onConfirm = viewModel::deliver,
        enabled = !busy && order.amountDuePiastres != null,
        modifier = Modifier.testTag("courier_main"),
    )
}

/** The customer is not there: ten minutes of waiting, then the office is told and calls the courier back. */
@Composable
private fun AbsentPanel(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val colors = MinyaTheme.colors
    val waited = state.absentSeconds ?: return
    var reported by rememberSaveable(order.id) { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(MinyaRadii.card)).background(colors.paper).padding(MinyaSpacing.s16).testTag("courier_absent"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup),
    ) {
        if (reported) {
            Text(stringResource(R.string.courier_absent_reported), style = MinyaTheme.typography.cardHeadline, color = colors.tealDark)
        } else if (waited < ABSENT_WAIT_S) {
            Text(stringResource(R.string.courier_absent_waiting, clockOf(ABSENT_WAIT_S - waited)), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
            TextLinkButton(stringResource(R.string.courier_back), viewModel::stopAbsentWait, Modifier.fillMaxWidth())
        } else {
            Text(stringResource(R.string.courier_absent_done), style = MinyaTheme.typography.cardBody, color = colors.ink)
            PrimaryButton(
                stringResource(R.string.courier_absent_tell),
                { reported = true; viewModel.reportProblem("customer_absent"); viewModel.stopAbsentWait() },
                Modifier.fillMaxWidth().testTag("courier_absent_tell"),
            )
        }
    }
}

/** Ten minutes at the door before the office is told the customer is not there. */
internal const val ABSENT_WAIT_S = 600

/** A button's worth of camera: takes a photo, shrinks it, and hands the JPEG over. Falls back to the gallery in test builds. */
@Composable
internal fun rememberPhotoTaker(onJpeg: (ByteArray) -> Unit): () -> Unit {
    val context = LocalContext.current
    val appContext = context.applicationContext
    val scope = rememberCoroutineScope()
    var pendingCamera by rememberSaveable { mutableStateOf<String?>(null) }
    val read: (Uri, File?) -> Unit = { uri, temp ->
        scope.launch {
            PhotoProcessor.processUri(appContext, uri).onSuccess { attachment ->
                val file = File(attachment.localFilePath)
                val bytes = withContext(Dispatchers.IO) { file.readBytes().also { file.delete() } }
                onJpeg(bytes)
            }
            withContext(Dispatchers.IO) { temp?.delete() }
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
    return {
        scope.launch {
            // Making the file and its link touches the disk: not on the main thread.
            val made = withContext(Dispatchers.IO) {
                val file = runCatching { PhotoProcessor.createTempCameraFile(context) }.getOrNull()
                val uri = file?.let {
                    runCatching { androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", it) }.getOrNull()
                }
                if (file != null && uri != null) file to uri else null
            }
            if (made != null) {
                pendingCamera = made.first.path
                camera.launch(made.second)
            } else {
                gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
        }
    }
}

internal fun stateTitle(state: OrderState) = when (state) {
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
