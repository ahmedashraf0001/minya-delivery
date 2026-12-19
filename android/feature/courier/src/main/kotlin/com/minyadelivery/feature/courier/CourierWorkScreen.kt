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
    /** The office's number for «كلّم المكتب»; without it that row is not shown. */
    adminPhone: String? = null,
) {
    androidx.compose.runtime.CompositionLocalProvider(LocalOfficePhone provides adminPhone) { WorkStages(viewModel, town, offShift, modifier) }
}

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
internal fun noticeText(notice: CourierNotice): String = stringResource(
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
internal fun NoticeLine(text: String?, modifier: Modifier = Modifier) {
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
internal fun OfferCountdown(secondsLeft: Int) {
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
internal fun OfferBody(offer: CourierOffer, state: CourierWorkUiState, onShopTap: (SuggestedShop) -> Unit) {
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
internal fun OfferAnswers(offer: CourierOffer, state: CourierWorkUiState, onAccept: () -> Unit, onDecline: () -> Unit) {
    SwipeToConfirm(
        text = stringResource(R.string.courier_swipe, stringResource(R.string.courier_offer_accept_word)),
        onConfirm = onAccept,
        enabled = CourierAction.ACCEPT_OFFER in offer.allowedActions && state.sending == null,
        modifier = Modifier.testTag("offer_accept"),
    )
    TextLinkButton(
        text = stringResource(R.string.courier_offer_decline),
        onClick = onDecline,
        destructive = true,
        modifier = Modifier.fillMaxWidth().testTag("offer_decline"),
    )
}

@Composable
internal fun rememberFace(bytes: ByteArray?): ImageBitmap? = remember(bytes) {
    bytes?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() }
}

/** Where to buy: the suggested shops, best first, each with why and how far. A tap shows it on the map. */
@Composable
internal fun ShopPicks(suggestions: ShopSuggestions?, loading: Boolean, compact: Boolean, onShopTap: (SuggestedShop) -> Unit) {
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
internal fun distanceText(metres: Int): String =
    if (metres < 1000) stringResource(R.string.courier_distance_m, (metres / 10) * 10)
    else stringResource(R.string.courier_distance_km, String.format(java.util.Locale.US, "%.1f", metres / 1000.0))

@Composable
internal fun categoryLabel(category: ShopCategory): String = stringResource(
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
internal fun AddShopSheet(adding: Boolean, onAdd: (String, ShopCategory) -> Unit, onClose: () -> Unit) {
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

@Composable
internal fun shopNoticeText(notice: ShopNotice): String = stringResource(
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
internal fun WaitingSheet(state: CourierWorkUiState, onEnd: () -> Unit) {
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

/** The customer owes a fine on the order that just ended: collect it now, or later. Never shown over an offer. */
@Composable
internal fun FineCard(due: FineDue, collecting: Boolean, onCollected: () -> Unit, onLater: () -> Unit) {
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

internal const val OFFER_SECONDS = 45f
