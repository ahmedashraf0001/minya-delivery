package com.minyadelivery.feature.order

import android.content.res.Resources
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.beforePickup
import com.minyadelivery.core.map.TrackingMapModel
import java.util.Locale

/** The one card under the live map: who, where to, how far and about how long. */
@Composable
internal fun OrderTrackingCard(order: OrderDetail, tracking: CourierTrackingUi, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    val resources = LocalResources.current
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.card))
            .background(colors.surface)
            .padding(MinyaSpacing.s16)
            .testTag("tracking_card"),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
    ) {
        Text(
            text = order.courierName?.takeIf { it.isNotBlank() } ?: stringResource(R.string.tracking_card_label),
            style = MinyaTheme.typography.titleButton,
            color = colors.ink,
        )
        Text(
            text = TrackingCopy.whereTo(resources, order),
            style = MinyaTheme.typography.body,
            color = colors.ink2,
        )
        val progress = tracking.progress
        if (progress != null && order.state != OrderState.ARRIVED && !tracking.lost) {
            val parts = listOfNotNull(
                TrackingCopy.distance(resources, progress.remainingM),
                progress.estimatedMinutes?.let { TrackingCopy.minutes(resources, it) },
            )
            Text(
                text = parts.joinToString(" · "),
                style = MinyaTheme.typography.tabularBody,
                color = colors.ink,
                modifier = Modifier.testTag("tracking_progress"),
            )
        }
        TrackingCopy.linkNote(resources, tracking)?.let { note ->
            Text(
                text = note,
                style = MinyaTheme.typography.secondary,
                color = if (tracking.lost) colors.ink else colors.ink2,
                modifier = Modifier.testTag("tracking_note"),
            )
        }
    }
}

internal fun CourierTrackingUi.toMapModel(order: OrderDetail): TrackingMapModel = TrackingMapModel(
    fixes = fixes,
    fixesVersion = fixesVersion,
    fixesReceivedAtMs = fixesReceivedAtMs,
    lost = lost,
    trip = trip,
    shop = order.purchasePoint,
    customer = order.addressPoint,
)

internal object TrackingCopy {
    fun whereTo(resources: Resources, order: OrderDetail): String = when {
        order.state == OrderState.ARRIVED -> resources.getString(R.string.tracking_arrived)
        order.state.beforePickup -> order.purchasePlaceText?.takeIf { it.isNotBlank() }
            ?.let { resources.getString(R.string.tracking_going_to_place, it) }
            ?: resources.getString(R.string.tracking_going_to_shop)
        else -> resources.getString(R.string.tracking_coming_to_you)
    }

    fun distance(resources: Resources, metres: Double): String = distanceText(
        metres = metres,
        km = { resources.getString(R.string.tracking_distance_km, it) },
        m = { resources.getString(R.string.tracking_distance_m, it) },
    )

    fun minutes(resources: Resources, minutes: Int): String =
        resources.getQuantityString(R.plurals.tracking_minutes, minutes, minutes)

    /** A word about the link when it is not simply live; the state is never shown by colour alone. */
    fun linkNote(resources: Resources, tracking: CourierTrackingUi): String? = when {
        tracking.lost -> resources.getString(R.string.tracking_lost)
        tracking.link == TrackingLink.REPLACED -> resources.getString(R.string.tracking_replaced)
        tracking.link == TrackingLink.DOWN -> resources.getString(R.string.tracking_down)
        !tracking.hasPosition && tracking.link == TrackingLink.CONNECTING -> resources.getString(R.string.tracking_connecting)
        !tracking.hasPosition -> resources.getString(R.string.tracking_waiting_position)
        else -> null
    }

    /** Under 1 km in whole tens of metres, above in kilometres with one decimal; Western digits. */
    fun distanceText(metres: Double, km: (String) -> String, m: (Int) -> String): String =
        if (metres < 1000) {
            m(((metres / 10).toInt().coerceAtLeast(1)) * 10)
        } else {
            km(String.format(Locale.US, "%.1f", metres / 1000))
        }
}
