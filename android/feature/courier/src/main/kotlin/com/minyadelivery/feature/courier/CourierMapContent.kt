package com.minyadelivery.feature.courier

import android.media.AudioManager
import android.media.ToneGenerator
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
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
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.FixedMapPin
import com.minyadelivery.core.designsystem.components.FloatingMapControl
import com.minyadelivery.core.designsystem.components.MapPinVisual
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.map.LiveTripMap
import com.minyadelivery.core.map.LiveTripMapState
import com.minyadelivery.core.map.LiveTripScene
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MapPointMarker
import com.minyadelivery.core.map.MapPopup
import com.minyadelivery.core.map.MapShopDot

/** What sits over the map besides the card: choosing a shop, or moving the customer's pin. */
private enum class Overlay { NONE, PICK_SHOP, MOVE_PIN }

private val TO_SHOP = setOf(OrderState.ACCEPTED, OrderState.AT_SOURCE, OrderState.PRICE_PENDING)

/**
 * On shift the map is always there: the courier, the town's shops, each request as a bubble with the customer's face,
 * and one card under it that is the offer or the one next step.
 */
@Composable
internal fun MapContent(
    viewModel: CourierWorkViewModel,
    state: CourierWorkUiState,
    town: BundledTown,
    notice: String?,
    modifier: Modifier,
) {
    val mapState = remember { LiveTripMapState() }
    val density = LocalDensity.current
    var cardHeight by remember { mutableStateOf(0.dp) }
    val order = state.order
    val offer = state.offer
    val you = stringResource(R.string.courier_you)
    var addingShop by rememberSaveable { mutableStateOf(false) }
    var overlay by rememberSaveable { mutableStateOf(Overlay.NONE) }
    var problems by rememberSaveable { mutableStateOf(false) }
    var farReason by rememberSaveable { mutableStateOf(false) }
    var phoneAnswer by rememberSaveable { mutableStateOf(false) }
    var noAnswer by rememberSaveable { mutableStateOf(false) }
    var pickedShopId by rememberSaveable { mutableStateOf<String?>(null) }

    val focusId = offer?.orderId ?: order?.id
    val suggestions = state.suggestions?.takeIf { it.orderId == focusId }
    val beforePurchase = order != null && order.state in TO_SHOP
    // Shops are named on the map until the purchase: the courier may still buy somewhere else.
    val labelled = beforePurchase || overlay == Overlay.PICK_SHOP
    val showPicks = offer != null || (order != null && order.state == OrderState.ACCEPTED && order.purchasePoint == null)
    val ranks = if (showPicks) suggestions?.shops?.associate { it.shop.id to it.rank }.orEmpty() else emptyMap()
    val kindWords = ShopCategory.entries.associateWith { categoryLabel(it) }
    val shops = remember(state.shops, ranks, labelled, kindWords) {
        val known = state.shops.map { MapShopDot(it.id, it.point, it.name, ranks[it.id], if (labelled) kindWords[it.category] else null) }
        // A suggested shop the town list has not loaded yet still shows.
        val extra = suggestions?.shops.orEmpty().filter { pick -> showPicks && known.none { it.id == pick.shop.id } }
            .map { MapShopDot(it.shop.id, it.shop.point, it.shop.name, it.rank) }
        known + extra
    }
    val offerFace = rememberFace(offer?.let { state.faces[it.orderId] })
    val orderFace = rememberFace(order?.let { state.faces[it.id] })
    val customerWord = stringResource(R.string.courier_customer_label)
    val popups = buildList {
        if (offer != null) {
            val spot = offer.roughPoint ?: offer.purchasePoint
            if (spot != null) {
                add(MapPopup(offer.orderId, spot, offerFace, offer.customerFirstName?.take(1).orEmpty(), MoneyFormatter.formatEgp(offer.deliveryFeePiastres), highlight = true))
            }
        }
        if (order != null && order.addressPoint != null) {
            add(
                MapPopup(
                    id = order.id,
                    point = order.addressPoint!!,
                    photo = orderFace,
                    initial = order.customerName?.trim()?.take(1).orEmpty(),
                    caption = order.customerName?.trim()?.substringBefore(' ')?.ifBlank { null } ?: customerWord,
                ),
            )
        }
    }
    val shopWord = stringResource(R.string.courier_shop_label)
    val refusedNote = stringResource(R.string.courier_refused_note)
    val places = buildList {
        order?.purchasePoint?.takeIf { order.state in TO_SHOP }?.let {
            add(MapPointMarker(it, MapPinKind.SHOP, order.purchasePlaceText?.takeIf { t -> t.isNotBlank() } ?: shopWord))
        }
    }

    // A new offer: show the courier, the request and the shops to buy from, all at once.
    LaunchedEffect(offer?.orderId) { if (offer != null) mapState.overview() }
    LaunchedEffect(suggestions?.orderId, suggestions?.shops?.size) { if (offer != null && suggestions != null) mapState.overview() }
    // Each leg: the whole way is shown for a moment, then the map follows the courier again.
    val stop = order?.let(::nextStopOf)
    LaunchedEffect(order?.id, stop) { if (stop != null) mapState.reframe() }
    // Near the stop: the card rises and the phone tells the courier without being looked at.
    val alert = rememberAlert()
    LaunchedEffect(state.nearStop) { if (state.nearStop) alert() }
    LaunchedEffect(state.answerBanner) { if (state.answerBanner != null) alert() }
    LaunchedEffect(order?.id) { overlay = Overlay.NONE; pickedShopId = null }

    BoxWithConstraints(modifier.fillMaxSize()) {
        val topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
        val tall = if (order != null) cardFraction(order).let { if (state.nearStop) maxOf(it, NEAR_FRACTION) else it } else if (offer != null) OFFER_FRACTION else WAITING_FRACTION
        val minHeight: Dp by animateDpAsState(maxHeight * tall, tween(CARD_MS), label = "courier_card_height")
        LiveTripMap(
            scene = LiveTripScene(viewModel.motion, state.revision, you, state.trip, places, shops, popups),
            state = mapState,
            town = town,
            clockMs = viewModel.steadyClockMs,
            description = stringResource(R.string.courier_map_cd),
            coveredTop = topInset + 64.dp,
            coveredBottom = cardHeight,
            onPopupTap = { mapState.overview() },
            onShopTap = { id ->
                if (labelled && overlay != Overlay.MOVE_PIN) {
                    pickedShopId = id
                    overlay = Overlay.PICK_SHOP
                }
            },
            modifier = Modifier.fillMaxSize(),
        )
        if (overlay == Overlay.MOVE_PIN) {
            FixedMapPin(MapPinVisual.CUSTOMER_CIRCLE, Modifier.align(Alignment.Center))
        }
        Row(
            Modifier.align(Alignment.TopEnd).padding(top = topInset + MinyaSpacing.s12, end = MinyaSpacing.s16),
            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
        ) {
            if (order == null && offer == null) {
                FloatingMapControl(stringResource(R.string.courier_add_shop), { addingShop = true }, Modifier.testTag("courier_add_shop"))
            }
            if (beforePurchase && overlay == Overlay.NONE) {
                FloatingMapControl(stringResource(R.string.courier_find_shop), { overlay = Overlay.PICK_SHOP }, Modifier.testTag("courier_find_shop"))
            }
            if (!mapState.isFollowing && overlay != Overlay.MOVE_PIN) {
                FloatingMapControl(stringResource(R.string.courier_follow), mapState::follow, Modifier.testTag("courier_follow"))
            }
        }
        val eta = state.eta
        val remaining = state.remainingM
        if (order != null && eta != null && remaining != null && overlay == Overlay.NONE && trackerStopOf(order).let { it == TrackerStop.SHOP || it == TrackerStop.CUSTOMER }) {
            DistanceChip(
                stringResource(R.string.courier_chip, eta.minutes, distanceText(remaining)),
                Modifier.align(Alignment.TopStart).padding(top = topInset + MinyaSpacing.s12, start = MinyaSpacing.s16),
            )
        }
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .heightIn(min = minHeight, max = maxHeight * MAX_FRACTION)
                .onSizeChanged { cardHeight = with(density) { it.height.toDp() } }
                .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                .background(MinyaTheme.colors.surface)
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = MinyaSpacing.s20, vertical = MinyaSpacing.s20)
                .animateContentSize(tween(CARD_MS))
                .testTag(if (offer != null) "courier_offer_sheet" else if (order == null) "courier_waiting" else "courier_order"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.betweenGroups),
        ) {
            Column(
                Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.betweenGroups),
            ) {
                val pickedShop = pickedShopId?.let { id -> state.shops.firstOrNull { it.id == id } }
                when {
                    overlay == Overlay.MOVE_PIN -> MovePinPanel(
                        onMove = { mapState.center?.let(viewModel::moveDrop); overlay = Overlay.NONE },
                        onCancel = { overlay = Overlay.NONE },
                    )
                    overlay == Overlay.PICK_SHOP && order != null -> ShopPicker(
                        shops = state.shops,
                        picked = pickedShop,
                        onPick = { pickedShopId = it?.id },
                        onBuyHere = { shop ->
                            viewModel.setPurchaseShop(shop)
                            viewModel.reportProblem("bought_elsewhere")
                            overlay = Overlay.NONE
                            pickedShopId = null
                        },
                        onAddShop = { addingShop = true },
                        onClose = { overlay = Overlay.NONE; pickedShopId = null },
                    )
                    offer != null -> Column(Modifier.fillMaxWidth().testTag("courier_offer"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
                        OfferCountdown(state.secondsLeft)
                        OfferBody(offer, state) { mapState.overview() }
                        NoticeLine(notice)
                        OfferAnswers(offer, state, viewModel::accept, viewModel::decline)
                    }
                    order == null -> {
                        state.undo?.let { UndoBar(it, viewModel::undo) }
                        if (state.offline || state.queued) OfflineStrip(state.pendingSteps)
                        NoticeLine(notice.takeIf { state.notice != CourierNotice.OFFLINE })
                        state.fineDue?.let { FineCard(it, state.collectingFine, viewModel::collectFine, viewModel::fineLater) }
                        WaitingSheet(state, viewModel::endShift)
                    }
                    else -> OrderCard(
                        order, state, viewModel,
                        CardActions(
                            onProblem = { problems = true },
                            onFarReason = { farReason = true },
                            onPhoneAnswer = { phoneAnswer = true },
                            onNoAnswer = { noAnswer = true },
                        ),
                    )
                }
                state.shopNotice?.let { shopNotice ->
                    Text(
                        shopNoticeText(shopNotice),
                        style = MinyaTheme.typography.cardBodyStrong,
                        color = if (shopNotice == ShopNotice.ADDED) MinyaTheme.colors.tealDark else MinyaTheme.colors.red,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = viewModel::dismissShopNotice)
                            .semantics { liveRegion = LiveRegionMode.Polite }
                            .testTag("courier_shop_notice"),
                    )
                }
            }
        }
    }
    if (problems && order != null) {
        ProblemSheet(
            rows = problemsFor(trackerStopOf(order), order.waitsForPriceApproval),
            officePhone = LocalOfficePhone.current?.takeIf { it.isNotBlank() },
            onPick = { problem, note ->
                problems = false
                when (problem) {
                    Problem.SHOP_CLOSED -> viewModel.closeUnavailable("shop_closed")
                    Problem.ITEM_MISSING -> viewModel.closeUnavailable("item_missing")
                    Problem.BOUGHT_ELSEWHERE -> overlay = Overlay.PICK_SHOP
                    Problem.NO_ANSWER -> viewModel.reportProblem("no_answer")
                    Problem.NO_RECEIPT -> viewModel.noReceipt()
                    Problem.CUSTOMER_ABSENT -> viewModel.startAbsentWait()
                    Problem.ADDRESS_CHANGED -> { overlay = Overlay.MOVE_PIN; mapState.overview() }
                    Problem.CUSTOMER_REFUSED -> viewModel.reportProblem("other", refusedNote)
                    Problem.OTHER -> viewModel.reportProblem("other", note)
                }
            },
            onClose = { problems = false },
        )
    }
    if (farReason) FarReasonSheet(onSend = { farReason = false; viewModel.arriveAtSource(it) }, onClose = { farReason = false })
    if (phoneAnswer && order != null) {
        PhoneAnswerSheet(
            customer = firstName(order),
            total = MoneyFormatter.formatEgp((order.quotedPricePiastres ?: 0L) + order.deliveryFeePiastres),
            onApproved = { phoneAnswer = false; viewModel.customerApproved(it) },
            onRefused = { phoneAnswer = false; viewModel.customerRefusedByPhone() },
            onClose = { phoneAnswer = false },
        )
    }
    if (noAnswer) NoAnswerSheet(onGiveUp = { noAnswer = false; viewModel.customerDidNotAnswer() }, onClose = { noAnswer = false })
    if (addingShop) {
        AddShopSheet(
            adding = state.addingShop,
            onAdd = { name, category -> viewModel.addShop(name, category) },
            onClose = { addingShop = false },
        )
    }
    // Close the sheet once the shop is on the map.
    LaunchedEffect(state.shopNotice) {
        if (state.shopNotice == ShopNotice.ADDED || state.shopNotice == ShopNotice.ALREADY_THERE) addingShop = false
    }
}

/** The office's number for the problem sheet; without it the row is not shown. */
internal val LocalOfficePhone = androidx.compose.runtime.staticCompositionLocalOf<String?> { null }

private const val CARD_MS = 280
private const val MAX_FRACTION = 0.85f
private const val OFFER_FRACTION = 0.5f
private const val WAITING_FRACTION = 0.3f
private const val NEAR_FRACTION = 0.5f

/** «حرّك الخريطة»: the pin stays in the middle and the courier moves the map under it. */
@Composable
private fun MovePinPanel(onMove: () -> Unit, onCancel: () -> Unit) {
    val colors = MinyaTheme.colors
    Column(Modifier.fillMaxWidth().testTag("courier_move_pin"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        Text(stringResource(R.string.courier_move_title), style = MinyaTheme.typography.cardHeadline, color = colors.ink)
        Text(stringResource(R.string.courier_move_body), style = MinyaTheme.typography.cardBody, color = colors.ink2)
        PrimaryButton(stringResource(R.string.courier_move_here), onMove, Modifier.fillMaxWidth().testTag("courier_move_here"))
        TextLinkButton(stringResource(R.string.courier_back), onCancel, Modifier.fillMaxWidth())
    }
}

/** The time and the distance to the next stop, small, on the map. */
@Composable
private fun DistanceChip(text: String, modifier: Modifier) {
    val colors = MinyaTheme.colors
    Text(
        text,
        style = MinyaTheme.typography.cardBodyStrong,
        color = colors.ink,
        modifier = modifier
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.surface)
            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s4)
            .testTag("courier_chip"),
    )
}

/** A short tone and a buzz: the card has something to ask, and the courier may not be looking at the phone. */
@Composable
private fun rememberAlert(): () -> Unit {
    val context = LocalContext.current
    val tone = remember { runCatching { ToneGenerator(AudioManager.STREAM_NOTIFICATION, TONE_VOLUME) }.getOrNull() }
    DisposableEffect(tone) { onDispose { tone?.release() } }
    return {
        tone?.startTone(ToneGenerator.TONE_PROP_ACK, TONE_MS)
        context.getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createOneShot(BUZZ_MS, VibrationEffect.DEFAULT_AMPLITUDE))
    }
}

private const val TONE_VOLUME = 80
private const val TONE_MS = 300
private const val BUZZ_MS = 250L
