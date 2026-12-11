package com.minyadelivery.feature.order

import com.minyadelivery.core.designsystem.theme.OnYellow
import android.content.ActivityNotFoundException
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.snap
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.platform.LocalLayoutDirection
import kotlinx.coroutines.delay
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.fadeOut
import androidx.compose.animation.fadeIn
import androidx.compose.animation.expandVertically
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.EnterTransition
import android.provider.Settings
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.RiderIllustration
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.map.LiveTripMap
import com.minyadelivery.core.map.LiveTripMapState
import com.minyadelivery.core.map.LiveTripScene
import com.minyadelivery.core.map.MapPinKind
import com.minyadelivery.core.map.MapPointMarker

/** The courier on the map and one sheet that says where the order stands. */
@Composable
fun OrderTrackingContent(
    order: OrderDetail,
    state: OrderTrackingUiState,
    motion: CourierMotion,
    steadyClockMs: () -> Long,
    town: BundledTown,
    notice: String?,
    isCancelling: Boolean,
    onBack: () -> Unit,
    onRequestCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val mapState = remember { LiveTripMapState() }
    val courierName = order.courierName?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_courier_default_name)
    val customerLabel = stringResource(R.string.order_track_home_label)
    val shopLabel = order.purchasePlaceText?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_track_shop_label)
    val places = remember(order.purchasePoint, order.addressPoint, shopLabel, customerLabel) {
        listOfNotNull(
            order.purchasePoint?.let { MapPointMarker(it, MapPinKind.SHOP, shopLabel) },
            order.addressPoint?.let { MapPointMarker(it, MapPinKind.CUSTOMER, customerLabel) },
        )
    }
    var sheetHeight by remember { mutableStateOf(260.dp) }
    val topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()

    BoxWithConstraints(modifier.fillMaxSize().background(MinyaTheme.colors.bg).testTag("order_tracking_root")) {
        LiveTripMap(
            scene = LiveTripScene(motion, state.revision, courierName, state.trip, places),
            state = mapState,
            town = town,
            clockMs = steadyClockMs,
            description = stringResource(R.string.order_track_map_cd, courierName),
            coveredTop = topInset + FLOATING_SIZE + MinyaSpacing.s16,
            coveredBottom = sheetHeight,
            modifier = Modifier.fillMaxSize(),
        )

        FloatingButton(
            text = "→",
            description = stringResource(R.string.order_track_back_cd),
            onClick = onBack,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(top = topInset)
                .padding(MinyaSpacing.s16)
                .testTag("tracking_back_button"),
        )
        if (!mapState.isFollowing && state.courierSeen) {
            FloatingButton(
                text = stringResource(R.string.order_track_follow, courierName),
                description = null,
                onClick = mapState::follow,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(bottom = sheetHeight)
                    .padding(MinyaSpacing.s16)
                    .testTag("tracking_follow_button"),
            )
        }

        TrackingSheet(
            order = order,
            state = state,
            courierName = courierName,
            notice = notice,
            isCancelling = isCancelling,
            onRequestCancel = onRequestCancel,
            maxHeight = maxHeight * 0.72f,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .onSizeChanged { sheetHeight = with(density) { it.height.toDp() } },
        )
    }
}

private val FLOATING_SIZE = 48.dp
private const val CLOSED_SHARE = 0.66f
private val SHEET_SHAPE = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)

@Composable
private fun FloatingButton(text: String, description: String?, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(MinyaRadii.control)
    Box(
        modifier = modifier
            .shadow(6.dp, shape)
            .clip(shape)
            .background(MinyaTheme.colors.surface)
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier)
            .heightIn(min = FLOATING_SIZE)
            .padding(horizontal = MinyaSpacing.s16),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, style = MinyaTheme.typography.bodyBold, color = MinyaTheme.colors.ink)
    }
}

@Composable
private fun TrackingSheet(
    order: OrderDetail,
    state: OrderTrackingUiState,
    courierName: String,
    notice: String?,
    isCancelling: Boolean,
    onRequestCancel: () -> Unit,
    maxHeight: Dp,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val arrived = order.state == OrderState.ARRIVED
    var isOpen by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    val reducedMotion = remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    // The "courier accepted" moment plays once per order when the trip starts; arrival keeps its band.
    var acceptedMoment by rememberSaveable(order.id) { mutableStateOf(order.state == OrderState.ACCEPTED) }
    LaunchedEffect(acceptedMoment) {
        if (acceptedMoment) {
            delay(ACCEPTED_MOMENT_MS)
            acceptedMoment = false
        }
    }
    val toggleLabel = stringResource(if (isOpen) R.string.order_track_less else R.string.order_track_more)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .shadow(16.dp, SHEET_SHAPE)
            .clip(SHEET_SHAPE)
            .background(colors.surface)
            // Closed, the sheet keeps half the screen for the map even at the largest font; its content scrolls.
            .heightIn(max = if (isOpen) maxHeight else maxHeight * CLOSED_SHARE)
            .navigationBarsPadding(),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(FLOATING_SIZE / 2)
                .pointerInput(Unit) {
                    detectVerticalDragGestures { _, drag ->
                        if (drag < -4) isOpen = true
                        if (drag > 4) isOpen = false
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(width = 44.dp, height = 5.dp).clip(CircleShape).background(colors.paperPress))
        }

        Column(
            modifier = Modifier
                .verticalScroll(rememberScrollState())
                .testTag("tracking_sheet"),
        ) {
            // Moments under 900 ms; with reduced motion the band just appears and goes.
            val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
            AnimatedVisibility(
                visible = arrived || acceptedMoment,
                enter = if (reducedMotion) EnterTransition.None else expandVertically(tween(MOMENT_MS)) + fadeIn(tween(MOMENT_MS)),
                exit = if (reducedMotion) ExitTransition.None else shrinkVertically(tween(MinyaMotion.durationLargeMs)) + fadeOut(),
            ) {
                Box(
                    modifier = Modifier.fillMaxWidth().background(colors.yellow).padding(top = MinyaSpacing.s12)
                        .testTag(if (arrived) "moment_arrived" else "moment_accepted"),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    OnYellow {
                    @Suppress("NAME_SHADOWING") val colors = MinyaTheme.colors
                    // The rider drives in from the start edge: towards the shop when accepted, to a stop at the door.
                    var shown by remember { mutableStateOf(reducedMotion) }
                    LaunchedEffect(Unit) { shown = true }
                    val away by animateFloatAsState(
                        targetValue = if (shown) 0f else 1f,
                        animationSpec = if (reducedMotion) snap() else tween(MOMENT_MS, easing = MinyaMotion.standardEasing),
                        label = "rider_in",
                    )
                    RiderIllustration(
                        Modifier.width(150.dp).graphicsLayer {
                            translationX = away * size.width * 2 * (if (rtl) 1 else -1)
                            alpha = 1f - away
                        },
                    )
                }
}
            }
            Column(
                modifier = Modifier.padding(horizontal = MinyaSpacing.s20, vertical = MinyaSpacing.s12),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                Headline(order, state, courierName)
                ProgressBar(state.progress)
                if (notice != null) {
                    Text(
                        text = notice,
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink2,
                        modifier = Modifier.testTag("tracking_notice"),
                    )
                }
                val due = order.amountDuePiastres
                if (arrived && due != null) {
                    Fact(stringResource(R.string.order_track_pay_now), MoneyFormatter.formatEgp(due), "tracking_amount_due")
                }
                order.courierPhone?.takeIf { it.isNotBlank() }?.let { CallButton(courierName, it) }
                Text(
                    text = toggleLabel,
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.teal,
                    textAlign = TextAlign.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(MinyaRadii.control))
                        .clickable(role = Role.Button) { isOpen = !isOpen }
                        .heightIn(min = MinyaSpacing.minTouchTarget)
                        .padding(vertical = MinyaSpacing.s12)
                        .testTag("tracking_details_toggle"),
                )
                if (isOpen) {
                    Details(order)
                    if (OrderAction.CANCEL in order.allowedActions) {
                        SecondaryButton(
                            text = stringResource(R.string.order_detail_cancel),
                            onClick = onRequestCancel,
                            enabled = !isCancelling,
                            destructive = true,
                            modifier = Modifier.fillMaxWidth().testTag("order_cancel_button"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Headline(order: OrderDetail, state: OrderTrackingUiState, courierName: String) {
    val colors = MinyaTheme.colors
    val lostFor = state.lostForMinutes
    val hasLead = state.minutesLeft != null || order.state == OrderState.ARRIVED
    val line = when {
        lostFor != null -> pluralStringResource(R.plurals.order_track_lost, lostFor, lostFor, courierName)
        !state.courierSeen && order.state != OrderState.ARRIVED -> stringResource(R.string.order_track_waiting_position, courierName)
        else -> null
    }
    val title = when (order.state) {
        OrderState.ACCEPTED -> stringResource(R.string.order_track_to_shop, courierName)
        OrderState.AT_SOURCE, OrderState.PRICE_PENDING -> stringResource(R.string.order_track_at_shop, courierName)
        OrderState.ARRIVED -> stringResource(R.string.order_track_arrived, courierName)
        else -> stringResource(R.string.order_track_to_you, courierName)
    }
    Column(
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (order.state == OrderState.ARRIVED) {
                Text(
                    text = stringResource(R.string.order_track_arrived_short),
                    style = MinyaTheme.typography.largeNumber,
                    color = colors.ink,
                )
            }
            state.minutesLeft?.let { minutes ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
                    modifier = Modifier.testTag("tracking_minutes"),
                ) {
                    val small = MinyaTheme.typography.body
                    Text(stringResource(R.string.order_track_about), style = small, color = colors.ink2, modifier = Modifier.alignByBaseline())
                    // Number and unit in one text, joined by a no-break space, so «د» stays with its number.
                    val unit = stringResource(R.string.order_track_minutes_short)
                    Text(
                        text = buildAnnotatedString {
                            append("$minutes")
                            withStyle(small.toSpanStyle().copy(color = colors.ink2)) { append("\u00A0$unit") }
                        },
                        style = MinyaTheme.typography.largeNumber,
                        color = colors.ink,
                        modifier = Modifier.alignByBaseline(),
                    )
                }
            }
            Text(
                text = title,
                style = MinyaTheme.typography.titleButton,
                color = colors.ink,
                textAlign = if (hasLead) TextAlign.End else TextAlign.Start,
                modifier = Modifier.weight(1f).testTag("tracking_title"),
            )
        }
        if (line != null) {
            Text(
                text = line,
                style = MinyaTheme.typography.body,
                color = colors.ink2,
                modifier = Modifier.testTag("tracking_signal_line"),
            )
        }
    }
}

@Composable
private fun ProgressBar(progress: Float) {
    val shown by animateFloatAsState(progress, tween(MinyaMotion.durationLargeMs, easing = MinyaMotion.standardEasing))
    Box(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(MinyaTheme.colors.paper)) {
        Box(
            Modifier
                .fillMaxWidth(shown.coerceIn(0f, 1f))
                .fillMaxHeight()
                .clip(CircleShape)
                .background(MinyaTheme.colors.teal),
        )
    }
}

/** Opens the phone's dialer with the number; the customer presses call there. */
@Composable
private fun CallButton(courierName: String, phone: String) {
    val context = LocalContext.current
    PrimaryButton(
        text = stringResource(R.string.order_track_call, courierName),
        onClick = {
            try {
                context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null)))
            } catch (_: ActivityNotFoundException) {
                // A tablet without a dialer: the number is in the details.
            }
        },
        modifier = Modifier.testTag("tracking_call_button"),
    )
}

@Composable
private fun Details(order: OrderDetail) {
    val resources = LocalResources.current
    Column(
        modifier = Modifier.fillMaxWidth().testTag("tracking_details"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Fact(stringResource(R.string.order_detail_requested_label), order.requestText)
        Fact(
            stringResource(R.string.order_detail_purchase_place_label),
            order.purchasePlaceText?.takeIf { it.isNotBlank() } ?: stringResource(R.string.order_any_nearby_place),
        )
        Fact(
            stringResource(R.string.order_delivery_address_title),
            listOfNotNull(order.addressStreet, order.addressLandmark).filter { it.isNotBlank() }.joinToString("، "),
        )
        Fact(stringResource(R.string.order_detail_approx_budget), MoneyFormatter.formatEgp(order.budgetPiastres))
        Fact(stringResource(R.string.order_detail_delivery_fee), MoneyFormatter.formatEgp(order.deliveryFeePiastres))
        Fact(
            stringResource(R.string.order_detail_payment_method),
            OrderCopy.paymentMethodLabel(resources, order.paymentMethod),
        )
        order.courierPhone?.takeIf { it.isNotBlank() }?.let {
            Fact(stringResource(R.string.order_track_courier_phone), "\u2066${PhoneRules.formatForDisplay(it)}\u2069")
        }
    }
}

@Composable
private fun Fact(label: String, value: String, tag: String? = null) {
    Row(
        modifier = Modifier.fillMaxWidth().then(if (tag != null) Modifier.testTag(tag) else Modifier),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
    ) {
        Text(label, style = MinyaTheme.typography.body, color = MinyaTheme.colors.ink2)
        Text(
            text = value,
            style = MinyaTheme.typography.tabularBody,
            color = MinyaTheme.colors.ink,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f),
        )
    }
}

private const val MOMENT_MS = 700
private const val ACCEPTED_MOMENT_MS = 2_400L
