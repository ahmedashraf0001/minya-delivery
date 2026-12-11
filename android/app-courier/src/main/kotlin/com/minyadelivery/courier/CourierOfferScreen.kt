package com.minyadelivery.courier

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierOffer
import kotlinx.coroutines.delay

/**
 * A new offer (design a-04a/a-04b). The yellow field carries the countdown and the trip distance;
 * the courier's earnings are not shown until the partner share is agreed (docs/VISUAL_RULES.md).
 */
@Composable
fun CourierOfferContent(
    offer: CourierOffer,
    busy: Boolean,
    problem: CourierProblem?,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onExpired: () -> Unit,
    onDismissProblem: () -> Unit,
    modifier: Modifier = Modifier,
    nowMs: () -> Long = System::currentTimeMillis,
) {
    val colors = MinyaTheme.colors
    var now by remember { mutableLongStateOf(nowMs()) }
    LaunchedEffect(offer.orderId, offer.expiresAtMs) {
        while (true) {
            now = nowMs()
            val left = offer.expiresAtMs?.let { it - now }
            if (left != null && left <= 0L) {
                onExpired()
                break
            }
            delay(250L)
        }
    }
    val secondsLeft = offer.expiresAtMs?.let { ((it - now + 999L) / 1000L).coerceAtLeast(0L).toInt() }
    val expired = secondsLeft == 0
    var showDetails by rememberSaveable(offer.orderId) { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("courier_offer_root"),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            // The screen's one yellow field.
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(bottomStart = MinyaRadii.yellowHeaderBottom, bottomEnd = MinyaRadii.yellowHeaderBottom))
                    .background(colors.yellow)
                    .statusBarsPadding()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = stringResource(R.string.courier_offer_badge),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                        modifier = Modifier.weight(1f),
                    )
                    if (secondsLeft != null) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(MinyaRadii.control))
                                .background(colors.ink)
                                .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s4)
                                .semantics { liveRegion = LiveRegionMode.Polite }
                                .testTag("courier_offer_countdown"),
                        ) {
                            Text(
                                text = if (expired) {
                                    stringResource(R.string.courier_offer_expired)
                                } else {
                                    stringResource(R.string.courier_offer_seconds, secondsLeft)
                                },
                                style = MinyaTheme.typography.secondaryTabular,
                                color = colors.onPrimary,
                            )
                        }
                    }
                }
                Text(
                    text = offer.tripDistanceM?.let { distanceText(it.toDouble()) }
                        ?: stringResource(R.string.courier_offer_no_distance),
                    style = MinyaTheme.typography.largeNumber,
                    color = colors.ink,
                    modifier = Modifier.testTag("courier_offer_distance"),
                )
                if (offer.tripDistanceM != null) {
                    Text(
                        text = stringResource(R.string.courier_offer_distance_label),
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink,
                    )
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
            ) {
                CourierProblemBanner(problem = problem, onDismiss = onDismissProblem)
                CourierCard {
                    Text(
                        text = offer.purchasePlaceText ?: stringResource(R.string.courier_offer_any_shop),
                        style = MinyaTheme.typography.titleButton,
                        color = colors.ink,
                    )
                    Text(
                        text = listOfNotNull(offer.zoneName, offer.addressStreet).joinToString(" · "),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )
                }
                Text(
                    text = stringResource(if (showDetails) R.string.courier_offer_hide_details else R.string.courier_offer_details),
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.teal,
                    modifier = Modifier
                        .heightIn(min = MinyaSpacing.minTouchTarget)
                        .clickable { showDetails = !showDetails }
                        .padding(vertical = MinyaSpacing.s12)
                        .testTag("courier_offer_details_toggle"),
                )
                if (showDetails) {
                    CourierCard(modifier = Modifier.testTag("courier_offer_details")) {
                        CourierInfoRow(stringResource(R.string.courier_offer_request), offer.requestText)
                        CourierInfoRow(stringResource(R.string.courier_offer_area), offer.zoneName)
                        CourierInfoRow(stringResource(R.string.courier_offer_budget), money(offer.budgetPiastres))
                        CourierInfoRow(stringResource(R.string.courier_offer_fee), money(offer.deliveryFeePiastres))
                        CourierInfoRow(stringResource(R.string.courier_offer_payment), paymentLabel(offer.paymentMethod))
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val canAccept = CourierAction.ACCEPT_OFFER in offer.allowedActions && !expired
            PrimaryButton(
                text = stringResource(R.string.courier_offer_accept),
                onClick = onAccept,
                enabled = canAccept && !busy,
                loading = busy,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("courier_offer_accept"),
            )
            if (CourierAction.DECLINE_OFFER in offer.allowedActions) {
                Text(
                    text = stringResource(R.string.courier_offer_decline),
                    style = MinyaTheme.typography.bodyBold,
                    color = colors.red,
                    modifier = Modifier
                        .heightIn(min = MinyaSpacing.minTouchTarget)
                        .clickable(enabled = !busy && !expired, onClick = onDecline)
                        .padding(horizontal = MinyaSpacing.s24, vertical = MinyaSpacing.s12)
                        .testTag("courier_offer_decline"),
                )
            }
        }
    }
}
