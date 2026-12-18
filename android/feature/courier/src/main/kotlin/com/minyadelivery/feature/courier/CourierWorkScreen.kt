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
import androidx.compose.foundation.border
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
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.RiderIllustration
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.map.LiveTripMap
import com.minyadelivery.core.map.LiveTripMapState
import com.minyadelivery.core.map.LiveTripScene
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MapPointMarker
import com.minyadelivery.core.map.MapPopup
import com.minyadelivery.core.map.MapShopDot
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopSuggestions
import com.minyadelivery.core.domain.SuggestedShop
import android.graphics.BitmapFactory
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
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
    val stage = if (state.shift == ShiftState.OFF || state.shift == ShiftState.STARTING) WorkStage.OFF else WorkStage.MAP
    val reducedMotion = MinyaTheme.reducedMotion
    AnimatedContent(
        targetState = stage,
        transitionSpec = {
            if (reducedMotion) {
                fadeIn(tween(0)) togetherWith fadeOut(tween(0))
            } else {
                minyaScreenTransition(forward = targetState.ordinal > initialState.ordinal, reducedMotion = false)
            }
        },
        label = "courier_stage",
    ) { shown ->
        when (shown) {
            WorkStage.OFF -> offShift(state.shift == ShiftState.STARTING, notice, viewModel::startShift)
            WorkStage.MAP -> MapContent(viewModel, state, town, notice, modifier)
        }
    }
}

private enum class WorkStage { OFF, MAP }

@Composable
private fun noticeText(notice: CourierNotice): String = stringResource(
    when (notice) {
        CourierNotice.OFFLINE -> R.string.courier_notice_offline
        CourierNotice.OFFER_EXPIRED -> R.string.courier_notice_offer_expired
        CourierNotice.OFFER_TAKEN -> R.string.courier_notice_offer_taken
        CourierNotice.PRICE_NOT_APPROVED -> R.string.courier_notice_price_not_approved
        CourierNotice.SHIFT_HAS_ORDER -> R.string.courier_notice_shift_has_order
        CourierNotice.INACTIVE -> R.string.courier_notice_inactive
        CourierNotice.RECEIPT_REQUIRED -> R.string.courier_notice_receipt_required
        CourierNotice.PHOTO_FAILED -> R.string.courier_notice_photo_failed
        CourierNotice.CHANGED_ON_SERVER -> R.string.courier_notice_changed
        CourierNotice.FAILED -> R.string.courier_notice_failed
    },
)

/** One short line, one line tall; the mark is a shape, so it never relies on colour alone. */
@Composable
private fun NoticeLine(text: String?, modifier: Modifier = Modifier) {
    if (text == null) return
    val colors = MinyaTheme.colors
    val shape = RoundedCornerShape(MinyaRadii.card)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.redSoft)
            .border(1.5.dp, colors.red, shape)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("courier_notice"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Box(Modifier.size(24.dp).clip(CircleShape).background(colors.red), contentAlignment = Alignment.Center) {
            Text("!", style = MinyaTheme.typography.bodyBold, color = colors.surface)
        }
        Text(text, style = MinyaTheme.typography.bodyBold, color = colors.red, modifier = Modifier.weight(1f))
    }
}

/** The offer's countdown: the bar drains from the start edge as the seconds run out. Stays on top of the sheet. */
@Composable
private fun OfferCountdown(secondsLeft: Int) {
    val colors = MinyaTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(colors.paperPress)) {
            Box(
                Modifier
                    .fillMaxWidth((secondsLeft / OFFER_SECONDS).coerceIn(0f, 1f))
                    .height(8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(colors.yellow),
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
}

/** What the offer says, in the scrolling middle: what to buy, the fee, where to, and one quiet line. */
@Composable
private fun OfferBody(offer: CourierOffer, state: CourierWorkUiState, onShopTap: (SuggestedShop) -> Unit) {
    val colors = MinyaTheme.colors
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
            Text(offer.requestText, style = MinyaTheme.typography.body, color = colors.ink)
            offer.purchasePlaceText?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MinyaTheme.typography.bodyBold, color = colors.tealDark)
            }
        }
        val fee = MoneyFormatter.formatEgp(offer.deliveryFeePiastres)
        val feeSaid = stringResource(R.string.courier_offer_fee_cd, fee)
        Text(
            fee,
            style = MinyaTheme.typography.largeNumber,
            color = colors.ink,
            modifier = Modifier.semantics { contentDescription = feeSaid }.testTag("offer_fee"),
        )
    }
    offer.zoneName?.takeIf { it.isNotBlank() }?.let {
        Text(stringResource(R.string.courier_offer_dropoff, it), style = MinyaTheme.typography.bodyBold, color = colors.tealDark)
    }
    Text(
        paymentText(offer.paymentMethod),
        style = MinyaTheme.typography.secondary,
        color = colors.ink2,
    )
    ShopPicks(state.suggestions?.takeIf { it.orderId == offer.orderId }, state.suggesting, compact = true, onShopTap = onShopTap)
}

/** The two answers, always in reach. «رفض» stays the quiet one. */
@Composable
private fun OfferAnswers(offer: CourierOffer, state: CourierWorkUiState, onAccept: () -> Unit, onDecline: () -> Unit) {
    PrimaryButton(
        text = stringResource(R.string.courier_offer_accept),
        onClick = onAccept,
        enabled = CourierAction.ACCEPT_OFFER in offer.allowedActions && state.sending == null && !state.queued,
        loading = state.sending == CourierAction.ACCEPT_OFFER,
        modifier = Modifier.fillMaxWidth().testTag("offer_accept"),
    )
    SecondaryButton(
        text = stringResource(R.string.courier_offer_decline),
        onClick = onDecline,
        enabled = CourierAction.DECLINE_OFFER in offer.allowedActions && state.sending == null && !state.queued,
        destructive = true,
        modifier = Modifier.fillMaxWidth().testTag("offer_decline"),
    )
}

@Composable
private fun rememberFace(bytes: ByteArray?): ImageBitmap? = remember(bytes) {
    bytes?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() }
}

/** Where to buy: the suggested shops, best first, each with why and how far. A tap shows it on the map. */
@Composable
private fun ShopPicks(suggestions: ShopSuggestions?, loading: Boolean, compact: Boolean, onShopTap: (SuggestedShop) -> Unit) {
    val colors = MinyaTheme.colors
    if (suggestions == null) {
        if (!loading) return
        Text(stringResource(R.string.courier_shops_loading), style = MinyaTheme.typography.secondary, color = colors.ink2, modifier = Modifier.testTag("courier_shops_loading"))
        return
    }
    if (suggestions.shops.isEmpty()) {
        // Nothing to suggest: one quiet line, no heading.
        Text(
            stringResource(R.string.courier_shops_none),
            style = MinyaTheme.typography.secondary,
            color = colors.ink2,
            modifier = Modifier.fillMaxWidth().testTag("courier_shop_picks"),
        )
        return
    }
    Column(Modifier.fillMaxWidth().testTag("courier_shop_picks"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.courier_shops_title), style = MinyaTheme.typography.bodyBold, color = colors.ink, modifier = Modifier.weight(1f))
            if (suggestions.byModel) {
                Text(stringResource(R.string.courier_shops_smart), style = MinyaTheme.typography.secondary, color = colors.tealDark)
            }
        }
        if (suggestions.needs.isNotEmpty()) {
            val labels = suggestions.needs.map { categoryLabel(it) }
            Text(
                labels.joinToString(" · "),
                style = MinyaTheme.typography.secondary,
                color = colors.ink2,
            )
        }
        for (pick in suggestions.shops.take(if (compact) 2 else 6)) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.card))
                    .background(colors.paper)
                    .clickable { onShopTap(pick) }
                    .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8)
                    .testTag("courier_shop_pick"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Box(Modifier.size(28.dp).clip(CircleShape).background(colors.yellow), contentAlignment = Alignment.Center) {
                    Text(pick.rank.toString(), style = MinyaTheme.typography.bodyBold, color = colors.ink)
                }
                Column(Modifier.weight(1f)) {
                    Text(pick.shop.name, style = MinyaTheme.typography.bodyBold, color = colors.ink, maxLines = 1)
                    Text(pick.reason, style = MinyaTheme.typography.secondary, color = colors.ink2, maxLines = 1)
                }
                pick.distanceM?.let {
                    Text(distanceText(it), style = MinyaTheme.typography.secondaryTabular, color = colors.tealDark)
                }
            }
        }
    }
}

@Composable
private fun distanceText(metres: Int): String =
    if (metres < 1000) stringResource(R.string.courier_distance_m, (metres / 10) * 10)
    else stringResource(R.string.courier_distance_km, String.format(java.util.Locale.US, "%.1f", metres / 1000.0))

@Composable
private fun categoryLabel(category: ShopCategory): String = stringResource(
    when (category) {
        ShopCategory.BAKERY -> R.string.shop_bakery
        ShopCategory.PHARMACY -> R.string.shop_pharmacy
        ShopCategory.GROCERY -> R.string.shop_grocery
        ShopCategory.PRODUCE -> R.string.shop_produce
        ShopCategory.BUTCHER -> R.string.shop_butcher
        ShopCategory.POULTRY -> R.string.shop_poultry
        ShopCategory.FISH -> R.string.shop_fish
        ShopCategory.RESTAURANT -> R.string.shop_restaurant
        ShopCategory.SWEETS -> R.string.shop_sweets
        ShopCategory.CAFE -> R.string.shop_cafe
        ShopCategory.PHONES -> R.string.shop_phones
        ShopCategory.HARDWARE -> R.string.shop_hardware
        ShopCategory.AUTO_PARTS -> R.string.shop_auto_parts
        ShopCategory.STATIONERY -> R.string.shop_stationery
        ShopCategory.CLOTHES -> R.string.shop_clothes
        ShopCategory.HOME -> R.string.shop_home
        ShopCategory.OTHER -> R.string.shop_other
    },
)

/** The courier at a shop puts it on the map: its name and kind; the place is where the courier stands. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun AddShopSheet(adding: Boolean, onAdd: (String, ShopCategory) -> Unit, onClose: () -> Unit) {
    val colors = MinyaTheme.colors
    var name by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf<ShopCategory?>(null) }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.s24)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .testTag("courier_add_shop_sheet"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Text(stringResource(R.string.courier_add_shop_title), style = MinyaTheme.typography.screenQuestion, color = colors.ink)
            Text(stringResource(R.string.courier_add_shop_body), style = MinyaTheme.typography.body, color = colors.ink2)
            MinyaTextField(
                value = name,
                onValueChange = { name = it.take(80) },
                label = stringResource(R.string.courier_add_shop_name),
                placeholder = stringResource(R.string.courier_add_shop_name_hint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth(),
                inputModifier = Modifier.testTag("courier_add_shop_name"),
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
                for (option in ShopCategory.entries) {
                    val chosen = option == category
                    Text(
                        categoryLabel(option),
                        style = MinyaTheme.typography.bodyBold,
                        color = colors.ink,
                        modifier = Modifier
                            .clip(RoundedCornerShape(18.dp))
                            .background(if (chosen) colors.yellow else colors.paper)
                            .clickable { category = option }
                            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8)
                            .semantics { if (chosen) contentDescription = "✓" },
                    )
                }
            }
            PrimaryButton(
                text = stringResource(R.string.courier_add_shop_save),
                onClick = { category?.let { onAdd(name, it) } },
                enabled = !adding && name.trim().length >= 2 && category != null,
                loading = adding,
                modifier = Modifier.fillMaxWidth().testTag("courier_add_shop_save"),
            )
        }
    }
}

/** «اشتريت منين؟»: one tap on a shop teaches the shop list; never needed to go on. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoughtAtRow(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val colors = MinyaTheme.colors
    var naming by rememberSaveable(order.id) { mutableStateOf(false) }
    val chosen = state.boughtAt?.takeIf { it.orderId == order.id }
    val saved = chosen?.name
    if (saved != null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.courier_bought_at_done, saved),
                style = MinyaTheme.typography.secondary,
                color = colors.tealDark,
                modifier = Modifier.weight(1f).testTag("courier_bought_at_done"),
            )
            TextLinkButton(text = stringResource(R.string.courier_bought_at_change), onClick = viewModel::changeBoughtAt)
        }
        return
    }
    val saving = chosen != null
    val choices = remember(state.revision, state.shops, state.suggestions, order.id) { viewModel.boughtAtShops() }
    Text(stringResource(R.string.courier_bought_at), style = MinyaTheme.typography.secondary, color = colors.ink2)
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
        modifier = Modifier.testTag("courier_bought_at"),
    ) {
        for (shop in choices) {
            ShopChoice(shop.name, enabled = !saving) { viewModel.boughtAt(shop.id, null) }
        }
        ShopChoice(stringResource(R.string.courier_bought_at_other), enabled = !saving) { naming = true }
    }
    if (naming) {
        BoughtElsewhereSheet(
            onSave = { name ->
                viewModel.boughtAt(null, name)
                naming = false
            },
            onClose = { naming = false },
        )
    }
}

@Composable
private fun ShopChoice(text: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = MinyaTheme.colors
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .heightIn(min = MinyaSpacing.minTouchTarget)
            .clip(RoundedCornerShape(18.dp))
            .background(colors.paper)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s12),
    ) {
        Text(text, style = MinyaTheme.typography.bodyBold, color = if (enabled) colors.ink else colors.ink2, maxLines = 1)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BoughtElsewhereSheet(onSave: (String) -> Unit, onClose: () -> Unit) {
    val colors = MinyaTheme.colors
    var name by rememberSaveable { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = colors.surface, scrimColor = colors.scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin)
                .padding(bottom = MinyaSpacing.s24),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Text(stringResource(R.string.courier_bought_at_title), style = MinyaTheme.typography.screenQuestion, color = colors.ink)
            Text(stringResource(R.string.courier_bought_at_body), style = MinyaTheme.typography.body, color = colors.ink2)
            MinyaTextField(
                value = name,
                onValueChange = { name = it.take(80) },
                label = stringResource(R.string.courier_add_shop_name),
                placeholder = stringResource(R.string.courier_add_shop_name_hint),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth(),
                inputModifier = Modifier.testTag("courier_bought_at_name"),
            )
            PrimaryButton(
                text = stringResource(R.string.courier_bought_at_save),
                onClick = { onSave(name) },
                enabled = name.trim().length >= 2,
                modifier = Modifier.fillMaxWidth().testTag("courier_bought_at_save"),
            )
        }
    }
}

@Composable
private fun shopNoticeText(notice: ShopNotice): String = stringResource(
    when (notice) {
        ShopNotice.ADDED -> R.string.courier_shop_added
        ShopNotice.ALREADY_THERE -> R.string.courier_shop_already
        ShopNotice.NO_POSITION -> R.string.courier_shop_no_position
        ShopNotice.OUTSIDE_TOWN -> R.string.courier_shop_outside
        ShopNotice.FAILED -> R.string.courier_shop_failed
    },
)

@Composable
private fun paymentText(method: PaymentMethod) =
    stringResource(if (method == PaymentMethod.CASH) R.string.courier_payment_cash else R.string.courier_payment_prepaid)

@Composable
private fun QueuedLine() {
    Text(
        stringResource(R.string.courier_queued),
        style = MinyaTheme.typography.bodyBold,
        color = MinyaTheme.colors.ink2,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("courier_queued"),
    )
}

/**
 * On shift the map is always there: the courier, the town's shops, each request as a bubble with the customer's face,
 * and a sheet with the offer or the one next step.
 */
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
    val offer = state.offer
    val you = stringResource(R.string.courier_you)
    var addingShop by rememberSaveable { mutableStateOf(false) }

    val focusId = offer?.orderId ?: order?.id
    val suggestions = state.suggestions?.takeIf { it.orderId == focusId }
    // The picks matter until the courier says they are at the shop; after that only the way to the customer does.
    val showPicks = offer != null || (order != null && order.state == OrderState.ACCEPTED && order.purchasePoint == null)
    val ranks = if (showPicks) suggestions?.shops?.associate { it.shop.id to it.rank }.orEmpty() else emptyMap()
    val shops = remember(state.shops, ranks) {
        val known = state.shops.map { MapShopDot(it.id, it.point, it.name, ranks[it.id]) }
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
                add(
                    MapPopup(
                        id = offer.orderId,
                        point = spot,
                        photo = offerFace,
                        initial = offer.customerFirstName?.take(1).orEmpty(),
                        caption = MoneyFormatter.formatEgp(offer.deliveryFeePiastres),
                        highlight = true,
                    ),
                )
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
    val places = buildList {
        order?.purchasePoint?.takeIf { order.state in TO_SHOP }?.let { add(MapPointMarker(it, MapPinKind.SHOP, stringResource(R.string.courier_shop_label))) }
        // The customer's spot is the bubble with their face; a plain pin only when there is no spot for it.
    }

    // A new offer: show the courier, the request and the shops to buy from, all at once.
    LaunchedEffect(offer?.orderId) { if (offer != null) mapState.overview() }
    LaunchedEffect(suggestions?.orderId, suggestions?.shops?.size) { if (offer != null && suggestions != null) mapState.overview() }

    BoxWithConstraints(modifier.fillMaxSize()) {
        val topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
        LiveTripMap(
            scene = LiveTripScene(viewModel.motion, state.revision, you, state.trip, places, shops, popups),
            state = mapState,
            town = town,
            clockMs = viewModel.steadyClockMs,
            description = stringResource(R.string.courier_map_cd),
            coveredTop = topInset + 64.dp,
            coveredBottom = sheetHeight,
            onPopupTap = { mapState.overview() },
            modifier = Modifier.fillMaxSize(),
        )
        Row(
            Modifier.align(Alignment.TopEnd).padding(top = topInset + MinyaSpacing.s12, end = MinyaSpacing.s16),
            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
        ) {
            if (order == null && offer == null) {
                FloatingMapControl(
                    text = stringResource(R.string.courier_add_shop),
                    onClick = { addingShop = true },
                    modifier = Modifier.testTag("courier_add_shop"),
                )
            }
            if (!mapState.isFollowing) {
                FloatingMapControl(
                    text = stringResource(R.string.courier_follow),
                    onClick = mapState::follow,
                    modifier = Modifier.testTag("courier_follow"),
                )
            }
        }
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .heightIn(max = maxHeight * (if (offer != null) 0.62f else 0.7f))
                .onSizeChanged { sheetHeight = with(density) { it.height.toDp() } }
                .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                .background(MinyaTheme.colors.surface)
                .navigationBarsPadding()
                // The price is typed here: the keyboard pushes the sheet up instead of covering it.
                .imePadding()
                .padding(MinyaSpacing.s20)
                .testTag(if (offer != null) "courier_offer_sheet" else if (order == null) "courier_waiting" else "courier_order"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            // The top and the bottom stay where they are; only the middle scrolls.
            if (offer != null) OfferCountdown(state.secondsLeft)
            Column(
                Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                when {
                    offer != null -> Column(Modifier.fillMaxWidth().testTag("courier_offer"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
                        OfferBody(offer, state) { mapState.overview() }
                    }
                    order == null -> {
                        state.fineDue?.let { FineCard(it, state.collectingFine, viewModel::collectFine, viewModel::fineLater) }
                        WaitingSheet(state, viewModel::endShift)
                    }
                    else -> {
                        OrderBody(order, state, viewModel)
                        if (showPicks) ShopPicks(suggestions, state.suggesting, compact = false, onShopTap = { mapState.overview() })
                    }
                }
                state.shopNotice?.let { shopNotice ->
                    Text(
                        shopNoticeText(shopNotice),
                        style = MinyaTheme.typography.bodyBold,
                        color = if (shopNotice == ShopNotice.ADDED) MinyaTheme.colors.tealDark else MinyaTheme.colors.red,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = viewModel::dismissShopNotice)
                            .semantics { liveRegion = LiveRegionMode.Polite }
                            .testTag("courier_shop_notice"),
                    )
                }
            }
            val footer = offer != null || order != null || notice != null || state.queued
            if (footer) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
                    NoticeLine(notice)
                    if (state.queued) QueuedLine()
                    when {
                        offer != null -> OfferAnswers(offer, state, viewModel::accept, viewModel::decline)
                        order != null -> StepArea(order, state, viewModel)
                    }
                }
            }
        }
    }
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

@Composable
private fun WaitingSheet(state: CourierWorkUiState, onEnd: () -> Unit) {
    val colors = MinyaTheme.colors
    var confirming by rememberSaveable { mutableStateOf(false) }
    val delivered = state.delivered
    if (delivered != null) {
        // Replaced by the waiting words after a moment, or at once by an offer.
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(MinyaRadii.card)).background(colors.tealSoft).padding(MinyaSpacing.s20).testTag("courier_delivered"),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            Text(stringResource(R.string.courier_delivered_title), style = MinyaTheme.typography.screenQuestion, color = colors.tealDark)
            if (delivered.piastres > 0) {
                Text(
                    stringResource(R.string.courier_delivered_collected, MoneyFormatter.formatEgp(delivered.piastres)),
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.ink,
                )
            }
        }
    } else {
        Text(stringResource(R.string.courier_waiting_title), style = MinyaTheme.typography.screenQuestion, color = colors.ink, modifier = Modifier.testTag("courier_waiting"))
        Text(stringResource(R.string.courier_waiting_body), style = MinyaTheme.typography.body, color = colors.ink2)
    }
    if (!confirming) {
        TextLinkButton(
            stringResource(R.string.courier_shift_end),
            { confirming = true },
            Modifier.fillMaxWidth().testTag("courier_end_shift"),
        )
    } else {
        Text(stringResource(R.string.courier_end_confirm), style = MinyaTheme.typography.bodyBold, color = colors.ink)
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            SecondaryButton(
                text = stringResource(R.string.courier_end_yes),
                onClick = onEnd,
                enabled = state.shift == ShiftState.ON,
                destructive = true,
                modifier = Modifier.weight(1f).testTag("courier_end_shift_confirm"),
            )
            SecondaryButton(
                text = stringResource(R.string.courier_end_no),
                onClick = { confirming = false },
                modifier = Modifier.weight(1f).testTag("courier_end_shift_cancel"),
            )
        }
    }
}

/** The order's middle part, which scrolls: where we are, what and where to, the price or amount, and the call. */
@Composable
private fun OrderBody(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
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
        // The street first, the landmark quieter under it.
        Column(verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4)) {
            Text(
                listOfNotNull(order.zoneName, order.addressStreet).filter { it.isNotBlank() }.joinToString(" · "),
                style = MinyaTheme.typography.bodyBold,
                color = colors.tealDark,
            )
            order.addressLandmark?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MinyaTheme.typography.secondary, color = colors.ink2)
            }
        }
    }
    // The price once it is saved; the amount to collect once the order is at the door.
    when (stepOf(order)) {
        CourierStep.Purchase, CourierStep.WaitForCustomer -> (order.approvedPricePiastres ?: order.quotedPricePiastres)?.let {
            Text(MoneyFormatter.formatEgp(it), style = MinyaTheme.typography.largeNumber, color = colors.ink, modifier = Modifier.testTag("courier_price_saved"))
        }
        CourierStep.Deliver -> {
            Text(stringResource(R.string.courier_amount_due), style = MinyaTheme.typography.body, color = colors.ink2)
            Text(
                MoneyFormatter.formatEgp(order.amountDuePiastres ?: 0),
                style = MinyaTheme.typography.largeNumber,
                color = colors.ink,
                modifier = Modifier.testTag("courier_amount_due"),
            )
        }
        else -> Unit
    }
    if (stepOf(order) == CourierStep.WaitForCustomer) {
        Text(
            stringResource(R.string.courier_price_needs_ok),
            style = MinyaTheme.typography.body,
            color = colors.ink2,
        )
        if (CourierAction.ENTER_PRICE in order.allowedActions) {
            PriceEntry(order, state.sending != null || state.queued, state.sending == CourierAction.ENTER_PRICE, viewModel::enterPrice, again = true)
        }
    }

    if (order.state == OrderState.AT_SOURCE || order.state == OrderState.PRICE_PENDING) {
        BoughtAtRow(order, state, viewModel)
    }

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
    }
    LocalAdminPhone.current?.takeIf { it.isNotBlank() }?.let { office -> ProblemLink(office) }
}

/** The one main action of the step, pinned under the scrolling middle. */
@Composable
private fun StepArea(order: CourierOrder, state: CourierWorkUiState, viewModel: CourierWorkViewModel) {
    val busy = state.sending != null || state.queued
    when (val step = stepOf(order)) {
        is CourierStep.Go -> ArriveOrGo(order, step.action, busy, state.sending == step.action, viewModel)
        CourierStep.EnterPrice -> PriceEntry(order, busy, state.sending == CourierAction.ENTER_PRICE, viewModel::enterPrice)
        CourierStep.WaitForCustomer -> if (CourierAction.APPROVE_PRICE in order.allowedActions || CourierAction.REJECT_PRICE in order.allowedActions) {
            PhoneAnswer(order, busy, state.sending, viewModel)
        } else {
            PrimaryButton(
                text = stringResource(R.string.courier_wait_customer),
                onClick = {},
                enabled = false,
                modifier = Modifier.fillMaxWidth().testTag("courier_main"),
            )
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
        CourierStep.Deliver -> PrimaryButton(
            text = stringResource(R.string.courier_deliver),
            onClick = viewModel::deliver,
            enabled = !busy && order.amountDuePiastres != null,
            loading = state.sending == CourierAction.MARK_DELIVERED,
            modifier = Modifier.fillMaxWidth().testTag("courier_main"),
        )
        CourierStep.Nothing -> Unit
    }
}

/**
 * Over the budget: the customer answers in the app or on the phone. The courier records a phone answer; a refusal
 * ends the order, so it is asked about first. An answer in the app moves the step on by itself.
 */
@Composable
private fun PhoneAnswer(order: CourierOrder, busy: Boolean, sending: CourierAction?, viewModel: CourierWorkViewModel) {
    var refusing by rememberSaveable(order.id, order.version) { mutableStateOf(false) }
    var approving by rememberSaveable(order.id, order.version) { mutableStateOf(false) }
    val canApprove = CourierAction.APPROVE_PRICE in order.allowedActions
    val canRefuse = CourierAction.REJECT_PRICE in order.allowedActions
    if (approving) {
        // Where the yes was given, for the office's end-of-day review.
        Text(
            stringResource(R.string.courier_price_approved_how),
            style = MinyaTheme.typography.bodyBold,
            color = MinyaTheme.colors.ink,
            modifier = Modifier.fillMaxWidth().testTag("courier_price_approved_how"),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            PrimaryButton(
                text = stringResource(R.string.courier_price_by_phone),
                onClick = { approving = false; viewModel.customerApproved(AnswerChannel.PHONE) },
                enabled = !busy,
                loading = sending == CourierAction.APPROVE_PRICE,
                modifier = Modifier.weight(1f).testTag("courier_price_by_phone"),
            )
            PrimaryButton(
                text = stringResource(R.string.courier_price_by_whatsapp),
                onClick = { approving = false; viewModel.customerApproved(AnswerChannel.WHATSAPP) },
                enabled = !busy,
                modifier = Modifier.weight(1f).testTag("courier_price_by_whatsapp"),
            )
        }
        TextLinkButton(stringResource(R.string.courier_price_refuse_back), { approving = false }, Modifier.fillMaxWidth())
    } else if (!refusing) {
        Text(
            stringResource(R.string.courier_price_phone_hint),
            style = MinyaTheme.typography.secondary,
            color = MinyaTheme.colors.ink2,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            if (canApprove) {
                PrimaryButton(
                    text = stringResource(R.string.courier_price_phone_yes),
                    onClick = { approving = true },
                    enabled = !busy,
                    loading = sending == CourierAction.APPROVE_PRICE,
                    modifier = Modifier.weight(1f).testTag("courier_price_phone_yes"),
                )
            }
            if (canRefuse) {
                SecondaryButton(
                    text = stringResource(R.string.courier_price_phone_no),
                    onClick = { refusing = true },
                    enabled = !busy,
                    destructive = true,
                    modifier = Modifier.weight(1f).testTag("courier_price_phone_no"),
                )
            }
        }
    } else {
        Text(
            stringResource(R.string.courier_price_refuse_confirm),
            style = MinyaTheme.typography.bodyBold,
            color = MinyaTheme.colors.ink,
            modifier = Modifier.fillMaxWidth().testTag("courier_price_refuse_ask"),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            SecondaryButton(
                text = stringResource(R.string.courier_price_refuse_yes),
                onClick = { refusing = false; viewModel.customerRefusedByPhone() },
                enabled = !busy,
                destructive = true,
                modifier = Modifier.weight(1f).testTag("courier_price_refuse_yes"),
            )
            SecondaryButton(
                text = stringResource(R.string.courier_price_refuse_back),
                onClick = { refusing = false },
                modifier = Modifier.weight(1f).testTag("courier_price_refuse_back"),
            )
        }
    }
}

/** The customer owes a fine on the order that just ended: collect it now, or later. Never shown over an offer. */
@Composable
private fun FineCard(due: FineDue, collecting: Boolean, onCollected: () -> Unit, onLater: () -> Unit) {
    val colors = MinyaTheme.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(MinyaRadii.card)).background(colors.paper).padding(MinyaSpacing.s16).testTag("courier_fine"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Text(
            stringResource(R.string.courier_fine_title, MoneyFormatter.formatEgp(due.amountPiastres)),
            style = MinyaTheme.typography.titleButton,
            color = colors.ink,
        )
        Text(stringResource(R.string.courier_fine_body), style = MinyaTheme.typography.secondary, color = colors.ink2)
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            PrimaryButton(
                text = stringResource(R.string.courier_fine_collected),
                onClick = onCollected,
                enabled = !collecting,
                loading = collecting,
                modifier = Modifier.weight(1f).testTag("courier_fine_collected"),
            )
            SecondaryButton(
                text = stringResource(R.string.courier_fine_later),
                onClick = onLater,
                enabled = !collecting,
                modifier = Modifier.weight(1f).testTag("courier_fine_later"),
            )
        }
    }
}

/**
 * A step's button. «وصلت» is asked about first when the phone is far from the stop; it never blocks, because the
 * position can be wrong.
 */
@Composable
private fun ArriveOrGo(order: CourierOrder, action: CourierAction, busy: Boolean, sending: Boolean, viewModel: CourierWorkViewModel) {
    var farBy by rememberSaveable(order.id, order.state) { mutableStateOf<Int?>(null) }
    val far = farBy
    if (far == null) {
        PrimaryButton(
            text = stringResource(goText(action)),
            onClick = {
                val away = viewModel.distanceIfFar(action)
                if (away != null) farBy = away else viewModel.go(action)
            },
            enabled = !busy,
            loading = sending,
            modifier = Modifier.fillMaxWidth().testTag("courier_main"),
        )
    } else {
        Text(
            stringResource(R.string.courier_arrive_far, distanceText(far)),
            style = MinyaTheme.typography.bodyBold,
            color = MinyaTheme.colors.ink,
            modifier = Modifier.fillMaxWidth().testTag("courier_arrive_ask"),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12)) {
            PrimaryButton(
                text = stringResource(R.string.courier_arrive_yes),
                onClick = { farBy = null; viewModel.go(action) },
                enabled = !busy,
                loading = sending,
                modifier = Modifier.weight(1f).testTag("courier_main"),
            )
            SecondaryButton(
                text = stringResource(R.string.courier_arrive_no),
                onClick = { farBy = null },
                modifier = Modifier.weight(1f).testTag("courier_arrive_no"),
            )
        }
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
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        // The keyboard's done key records the price: the button may be under the keyboard.
        keyboardActions = KeyboardActions(onDone = { if (!busy) piastres?.let(onEnter) }),
        modifier = Modifier.fillMaxWidth(),
        inputModifier = Modifier.testTag("courier_price_input"),
    )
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
        // Why «اشتريت» is grey.
        else -> Text(stringResource(R.string.courier_notice_receipt_required), style = MinyaTheme.typography.body, color = MinyaTheme.colors.ink2, modifier = Modifier.testTag("courier_receipt_first"))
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
