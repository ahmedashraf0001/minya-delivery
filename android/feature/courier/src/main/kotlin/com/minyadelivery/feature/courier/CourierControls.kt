package com.minyadelivery.feature.courier

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CourierAction
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

private val TRACK = 56.dp
private val THUMB = 48.dp

/**
 * «اسحب: …»: the thumb sits at the start edge and is dragged to the far end to confirm. A plain tap does not confirm
 * (it is too easy to do by accident), but screen readers get a click action that does.
 */
@Composable
internal fun SwipeToConfirm(
    text: String,
    onConfirm: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = MinyaTheme.colors
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val offset = remember { Animatable(0f) }
    var travel by remember { mutableFloatStateOf(1f) }
    val shape = RoundedCornerShape(MinyaRadii.control)
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(TRACK)
            .alpha(if (enabled) 1f else 0.45f)
            .clip(shape)
            .background(colors.ink)
            .semantics(mergeDescendants = true) {
                role = Role.Button
                if (enabled) onClick(label = text) { onConfirm(); true }
            },
    ) {
        travel = with(density) { (maxWidth - THUMB - 8.dp).toPx() }.coerceAtLeast(1f)
        val sign = if (rtl) -1 else 1
        Text(
            text,
            style = MinyaTheme.typography.cardHeadline,
            color = colors.surface,
            textAlign = TextAlign.Center,
            modifier = Modifier.align(Alignment.Center).padding(horizontal = THUMB + 12.dp),
        )
        Box(
            Modifier
                .align(Alignment.CenterStart)
                .padding(start = 4.dp)
                .offset { IntOffset((offset.value * sign).roundToInt(), 0) }
                .size(THUMB)
                .clip(CircleShape)
                .background(colors.surface)
                .draggable(
                    orientation = Orientation.Horizontal,
                    enabled = enabled,
                    state = rememberDraggableState { delta ->
                        scope.launch { offset.snapTo((offset.value + delta * sign).coerceIn(0f, travel)) }
                    },
                    onDragStopped = {
                        scope.launch {
                            if (offset.value >= travel * CONFIRM_AT) onConfirm()
                            offset.animateTo(0f)
                        }
                    },
                ),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (rtl) "←" else "→", style = MinyaTheme.typography.cardHeadline, color = colors.ink)
        }
    }
}

private const val CONFIRM_AT = 0.8f

/** The five stops: each is a dot on a line. Done stops are filled, the stop now is ringed, queued ones are dashed. */
@Composable
internal fun TrackerBar(current: TrackerStop, queuedCount: Int, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    val labels = listOf(
        R.string.courier_stop_shop, R.string.courier_stop_price, R.string.courier_stop_purchase,
        R.string.courier_stop_customer, R.string.courier_stop_collect,
    )
    Row(modifier.fillMaxWidth().testTag("courier_tracker")) {
        TrackerStop.entries.forEachIndexed { index, stop ->
            val done = stop.ordinal < current.ordinal
            val isNow = stop == current
            val queued = done && stop.ordinal >= current.ordinal - queuedCount
            val said = stringResource(labels[index])
            Column(
                Modifier.weight(1f).semantics { contentDescription = said + if (isNow) " ✓" else "" },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup / 2),
            ) {
                Canvas(Modifier.fillMaxWidth().height(16.dp)) {
                    val y = size.height / 2
                    val line = colors.paperPress
                    if (index > 0) drawLine(if (done || isNow) colors.teal else line, Offset(size.width / 2, y), Offset(size.width, y), 2.dp.toPx())
                    if (index < TrackerStop.entries.size - 1) {
                        drawLine(if (done) colors.teal else line, Offset(0f, y), Offset(size.width / 2, y), 2.dp.toPx())
                    }
                    val c = Offset(size.width / 2, y)
                    when {
                        queued -> drawCircle(colors.ink2, 6.dp.toPx(), c, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round))
                        done -> drawCircle(colors.teal, 6.dp.toPx(), c)
                        isNow -> {
                            drawCircle(colors.surface, 7.dp.toPx(), c)
                            drawCircle(colors.teal, 7.dp.toPx(), c, style = Stroke(3.dp.toPx()))
                        }
                        else -> drawCircle(colors.paperPress, 5.dp.toPx(), c)
                    }
                }
                Text(
                    said,
                    style = MinyaTheme.typography.cardBody.copy(fontSize = MinyaTheme.typography.secondary.fontSize),
                    color = if (isNow) colors.ink else colors.ink2,
                    maxLines = 1,
                )
            }
        }
    }
}

/** The line above a card while the net is gone: how many steps wait to go out. */
@Composable
internal fun OfflineStrip(pendingSteps: Int, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    val text = if (pendingSteps > 0) {
        stringResource(R.string.courier_offline_waiting, pluralStringResource(R.plurals.courier_steps_waiting, pendingSteps, pendingSteps))
    } else {
        stringResource(R.string.courier_offline_plain)
    }
    Text(
        text,
        style = MinyaTheme.typography.cardBodyStrong,
        color = colors.ink,
        textAlign = TextAlign.Center,
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.paper)
            .padding(vertical = MinyaSpacing.s8, horizontal = MinyaSpacing.s12)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("courier_offline"),
    )
}

/** «اتسجّل: …» for a few seconds, with «رجوع» to take it back. */
@Composable
internal fun UndoBar(undo: UndoState, onUndo: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(colors.tealSoft)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s8)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("courier_undo"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Box(Modifier.size(28.dp).clip(CircleShape).background(colors.teal), contentAlignment = Alignment.Center) {
            Text(undo.secondsLeft.toString(), style = MinyaTheme.typography.cardBodyStrong, color = colors.onTeal)
        }
        Text(
            stringResource(R.string.courier_undo_done, stringResource(undoLabel(undo.action))),
            style = MinyaTheme.typography.cardBodyStrong,
            color = colors.tealDark,
            modifier = Modifier.weight(1f),
        )
        Text(
            stringResource(R.string.courier_undo_back),
            style = MinyaTheme.typography.cardBodyStrong,
            color = colors.ink,
            modifier = Modifier
                .clip(RoundedCornerShape(MinyaRadii.control))
                .clickable(onClick = onUndo)
                .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8)
                .testTag("courier_undo_button"),
        )
    }
}

private fun undoLabel(action: CourierAction) = when (action) {
    CourierAction.ACCEPT_OFFER -> R.string.courier_undo_accept
    CourierAction.ARRIVE_AT_SOURCE -> R.string.courier_go_arrive_at_source
    CourierAction.MARK_PURCHASED -> R.string.courier_undo_purchased
    CourierAction.MARK_DELIVERED -> R.string.courier_undo_delivered
    else -> R.string.courier_undo_arrived
}

/** A number pad of our own: the system keyboard would cover the card. */
@Composable
internal fun NumberPad(onDigit: (Int) -> Unit, onBackspace: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    val keys = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫")
    val erase = stringResource(R.string.courier_pad_erase)
    Column(modifier.fillMaxWidth().testTag("courier_pad"), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
        keys.chunked(3).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.inGroup)) {
                row.forEach { key ->
                    Box(
                        Modifier
                            .weight(1f)
                            .height(MinyaSpacing.minTouchTarget)
                            .clip(RoundedCornerShape(MinyaRadii.control))
                            .then(
                                if (key.isEmpty()) Modifier else Modifier
                                    .clickable { if (key == "⌫") onBackspace() else onDigit(key.toInt()) }
                                    .semantics { contentDescription = if (key == "⌫") erase else key }
                                    .testTag("pad_$key"),
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(key, style = MinyaTheme.typography.cardFigure.copy(fontSize = MinyaTheme.typography.screenQuestion.fontSize), color = colors.ink)
                    }
                }
            }
        }
    }
}
