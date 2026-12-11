package com.minyadelivery.core.designsystem.components

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import kotlin.math.PI
import kotlin.math.sin

/**
 * The rider on the move: wheels turn, bike and rider bob over the road, lines of speed trail behind.
 * The bike faces the start edge's opposite (left), so speed lines trail on the right.
 * With the phone's animations off it stands still.
 */
@Composable
fun RidingRider(
    modifier: Modifier = Modifier,
    width: Dp = 200.dp,
    showSpeedLines: Boolean = true,
) {
    val still = MinyaTheme.reducedMotion
    val transition = rememberInfiniteTransition(label = "riding")
    val wheel by transition.animateFloat(
        initialValue = 0f,
        targetValue = if (still) 0f else -360f,
        animationSpec = infiniteRepeatable(tween(WHEEL_TURN_MS, easing = LinearEasing)),
        label = "wheel",
    )
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = if (still) 0f else 1f,
        animationSpec = infiniteRepeatable(tween(BOB_MS, easing = LinearEasing)),
        label = "bob",
    )
    val bob = sin(phase * 2 * PI).toFloat() * 1.6f
    val lines = MinyaTheme.colors.ink2.copy(alpha = 0.35f)
    Box(modifier.width(width), contentAlignment = Alignment.Center) {
        if (showSpeedLines && !still) {
            // Three dashes behind the box, drifting backwards, each at its own pace.
            Canvas(Modifier.width(width).height(width * 150f / 240f)) {
                val unit = size.width / 240f
                for (k in 0 until 3) {
                    val t = (phase * (1.3f + k * 0.4f) + k * 0.33f) % 1f
                    val y = (52f + k * 18f) * unit
                    val x = (204f + t * 34f) * unit
                    val len = (14f - k * 3f) * unit
                    drawLine(lines.copy(alpha = lines.alpha * (1f - t)), Offset(x, y), Offset(x + len, y), strokeWidth = 3.5f * unit, cap = StrokeCap.Round)
                }
            }
        }
        RiderIllustration(Modifier.width(width), wheelTurnDeg = wheel, bob = bob, leanDeg = bob * 0.4f)
    }
}

/**
 * Loading: the rider rides on a road whose dashes run past. Says what is loading for screen readers.
 */
@Composable
fun RiderLoader(
    label: String?,
    modifier: Modifier = Modifier,
    width: Dp = 180.dp,
) {
    val still = MinyaTheme.reducedMotion
    val colors = MinyaTheme.colors
    val transition = rememberInfiniteTransition(label = "road")
    val road by transition.animateFloat(
        initialValue = 0f,
        targetValue = if (still) 0f else 1f,
        animationSpec = infiniteRepeatable(tween(ROAD_MS, easing = LinearEasing)),
        label = "road",
    )
    Column(
        modifier = modifier.semantics {
            liveRegion = LiveRegionMode.Polite
            if (label != null) contentDescription = label
        },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        RidingRider(width = width)
        Canvas(Modifier.width(width * 1.3f).height(6.dp)) {
            val dash = size.width / 7f
            val y = size.height / 2
            // Dashes move to the right: the rider goes left.
            for (k in -1..7) {
                val x = (k + road) * dash
                drawLine(colors.paperPress, Offset(x, y), Offset(x + dash * 0.55f, y), strokeWidth = size.height, cap = StrokeCap.Round)
            }
        }
        if (label != null) {
            Text(label, style = MinyaTheme.typography.body, color = colors.ink2, textAlign = TextAlign.Center)
        }
    }
}

/**
 * First appearance: rises a little and fades in. [index] staggers items of one screen.
 * Runs once per composition; with animations off the item is just there.
 */
@Composable
fun Modifier.riseIn(index: Int = 0, distance: Dp = 16.dp): Modifier {
    val still = MinyaTheme.reducedMotion
    val progress = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!still) {
            progress.animateTo(
                1f,
                tween(MinyaMotion.durationScreenMs + 120, delayMillis = index * MinyaMotion.staggerMs, easing = MinyaMotion.emphasizedEasing),
            )
        }
    }
    return graphicsLayer {
        val p = progress.value
        alpha = p
        translationY = (1f - p) * distance.toPx()
    }
}

/**
 * Screen to screen. Forward: the new screen comes from the end side (left in Arabic) over the old one,
 * which drifts the other way and fades. Back: the reverse.
 */
fun <S> AnimatedContentTransitionScope<S>.minyaScreenTransition(forward: Boolean, reducedMotion: Boolean): ContentTransform {
    if (reducedMotion) return fadeIn(tween(0)) togetherWith fadeOut(tween(0))
    val inMs = MinyaMotion.durationScreenMs
    val sign = if (forward) -1 else 1
    return (
        slideInHorizontally(tween(inMs, easing = MinyaMotion.emphasizedEasing)) { sign * it / 4 } +
            fadeIn(tween(inMs / 2, delayMillis = 40)) +
            scaleIn(tween(inMs, easing = MinyaMotion.emphasizedEasing), initialScale = 0.98f)
        ) togetherWith (
        slideOutHorizontally(tween(inMs - 80, easing = MinyaMotion.exitEasing)) { -sign * it / 10 } +
            fadeOut(tween(inMs / 2))
        )
}

/** A full-width box that centres the loader, for whole screens that are loading. */
@Composable
fun FullScreenLoader(label: String?, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        RiderLoader(label = label, modifier = Modifier.riseIn())
    }
}

private const val WHEEL_TURN_MS = 520
private const val BOB_MS = 680
private const val ROAD_MS = 600
