package com.minyadelivery.courier

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.tracking.TrackingLink
import java.util.Locale

/** The last problem as a banner; tapping it hides it. */
@Composable
fun CourierProblemBanner(problem: CourierProblem?, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    if (problem == null) return
    val (title, body) = problemText(problem)
    StatusMessageBanner(
        tone = if (problem == CourierProblem.Offline) MessageTone.OFFLINE else MessageTone.ERROR,
        title = title,
        body = body,
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onDismiss)
            .testTag("courier_problem"),
    )
}

@Composable
private fun problemText(problem: CourierProblem): Pair<String, String> = when (problem) {
    CourierProblem.Offline ->
        stringResource(R.string.courier_problem_offline_title) to stringResource(R.string.courier_problem_offline_body)
    CourierProblem.Server ->
        stringResource(R.string.courier_problem_server_title) to stringResource(R.string.courier_problem_server_body)
    CourierProblem.LoadFailed ->
        stringResource(R.string.courier_problem_load_title) to stringResource(R.string.courier_problem_load_body)
    CourierProblem.Stale ->
        stringResource(R.string.courier_problem_stale_title) to stringResource(R.string.courier_problem_stale_body)
    CourierProblem.OfferGone ->
        stringResource(R.string.courier_problem_offer_gone_title) to stringResource(R.string.courier_problem_offer_gone_body)
    CourierProblem.PhotoFailed ->
        stringResource(R.string.courier_problem_photo_title) to stringResource(R.string.courier_problem_photo_body)
    CourierProblem.EndShiftWithOrder ->
        stringResource(R.string.courier_problem_end_shift_title) to stringResource(R.string.courier_problem_end_shift_body)
    CourierProblem.Inactive ->
        stringResource(R.string.courier_problem_inactive_title) to stringResource(R.string.courier_problem_inactive_body)
    is CourierProblem.RateLimited ->
        stringResource(R.string.courier_problem_rate_title) to stringResource(R.string.courier_problem_rate_body)
    is CourierProblem.Refused -> stringResource(R.string.courier_problem_refused_title) to stringResource(
        when (problem.reason) {
            "receipt_required" -> R.string.courier_problem_refused_receipt
            "price_not_approved" -> R.string.courier_problem_refused_price
            "above_order_limit" -> R.string.courier_problem_refused_limit
            "collected_amount_mismatch" -> R.string.courier_problem_refused_amount
            else -> R.string.courier_problem_refused_other
        },
    )
}

/** A quiet line about the socket; nothing while it is live. */
@Composable
fun CourierLinkNote(link: TrackingLink?, modifier: Modifier = Modifier) {
    val text = when (link) {
        TrackingLink.CONNECTING -> stringResource(R.string.courier_link_connecting)
        TrackingLink.DOWN -> stringResource(R.string.courier_link_down)
        TrackingLink.REPLACED -> stringResource(R.string.courier_link_replaced)
        else -> return
    }
    Text(
        text = text,
        style = MinyaTheme.typography.secondary,
        color = MinyaTheme.colors.ink2,
        modifier = modifier.testTag("courier_link_note"),
    )
}

@Composable
fun paymentLabel(method: PaymentMethod): String = stringResource(
    when (method) {
        PaymentMethod.CASH -> R.string.courier_payment_cash
        PaymentMethod.VODAFONE_CASH -> R.string.courier_payment_vodafone
        PaymentMethod.INSTAPAY -> R.string.courier_payment_instapay
    },
)

@Composable
fun distanceText(meters: Double): String = if (meters >= 1_000.0) {
    stringResource(R.string.courier_distance_km, String.format(Locale.US, "%.1f", meters / 1_000.0))
} else {
    stringResource(R.string.courier_distance_m, (Math.round(meters / 10.0) * 10).toInt().coerceAtLeast(10))
}

/** A label and its value on one line, the value in tabular digits. */
@Composable
fun CourierInfoRow(label: String, value: String, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        verticalAlignment = Alignment.Top,
    ) {
        Text(
            text = label,
            style = MinyaTheme.typography.secondary,
            color = MinyaTheme.colors.ink2,
            modifier = Modifier.weight(0.38f),
        )
        Text(
            text = value,
            style = MinyaTheme.typography.body,
            color = MinyaTheme.colors.ink,
            modifier = Modifier.weight(0.62f),
        )
    }
}

@Composable
fun CourierCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(MinyaTheme.colors.paper)
            .padding(MinyaSpacing.s16),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) { content() }
}

fun money(piastres: Long): String = MoneyFormatter.formatEgp(piastres)
