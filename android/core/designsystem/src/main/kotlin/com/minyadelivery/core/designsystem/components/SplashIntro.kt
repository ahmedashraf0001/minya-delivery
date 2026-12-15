package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.designsystem.theme.OnYellow
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.sin

/**
 * The opening (design/v6 splash, REVIEW.md section 3). The road is there from the first frame and its dashes already run;
 * the rider rides in from the right on it, brakes in the middle and leans back, the name rises just above him, his box
 * hops once, then the yellow shrinks from the bottom into the next screen's field while the rider rides up onto its road,
 * and the rest fades into the screen underneath. About 1.8 s; it never takes a touch. With animations off: 300 ms, gone.
 *
 * [fieldHeight] is the height of the next screen's yellow field below the status bar (setup and home: 256).
 */
@Composable
fun SplashIntro(
    appName: String,
    townName: String,
    onFinished: () -> Unit,
    modifier: Modifier = Modifier,
    fieldHeight: Dp = 256.dp,
) {
    val colors = MinyaTheme.colors
    val still = MinyaTheme.reducedMotion
    var t by remember { mutableFloatStateOf(0f) } // ms since the first frame
    var road by remember { mutableFloatStateOf(0f) } // dash travel, in dash periods

    LaunchedEffect(Unit) {
        if (still) {
            delay(300)
            onFinished()
            return@LaunchedEffect
        }
        val start = withFrameMillis { it }
        var last = start
        while (t < TOTAL_MS) {
            withFrameMillis { now ->
                road += roadSpeed(t) * (now - last) / ROAD_PERIOD_MS
                last = now
                t = (now - start).toFloat()
            }
        }
        onFinished()
    }

    val density = LocalDensity.current
    val statusTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    BoxWithConstraints(
        modifier
            .fillMaxSize()
            .graphicsLayer { alpha = 1f - ease(seg(t, FADE_FROM, TOTAL_MS)) }
            .semantics { contentDescription = "$appName · $townName" }
            .testTag("splash"),
    ) {
        val full = maxHeight
        val settle = statusTop + fieldHeight
        val shrink = MinyaMotion.emphasizedEasing.transform(seg(t, SHRINK_FROM, SHRINK_TO))
        val yellowHeight = lerp(full, settle, shrink)
        val roadBottom = lerp(full * 0.33f, full - settle + 22.dp, shrink) // distance of the road from the screen's foot
        val corner = lerp(0.dp, MinyaRadii.yellowHeaderBottom, seg(t, SHRINK_FROM, SHRINK_FROM + 120f))

        Box(
            Modifier
                .fillMaxWidth()
                .height(yellowHeight)
                .clip(RoundedCornerShape(bottomStart = corner, bottomEnd = corner))
                .background(colors.yellow),
        )

        // The road: dashes running to the right while the rider goes left.
        val dashColor = MinyaTheme.illustrationColors.ink.copy(alpha = 0.28f)
        Canvas(
            Modifier
                .align(Alignment.BottomCenter)
                .offset(y = -roadBottom + 3.dp)
                .fillMaxWidth()
                .height(6.dp),
        ) {
            val period = 44.dp.toPx()
            val dash = 22.dp.toPx()
            var x = -period + (road % 1f) * period
            while (x < size.width) {
                drawRoundRect(dashColor, Offset(x, 0f), Size(dash, size.height), CornerRadius(size.height / 2))
                x += period
            }
        }

        // The name, just above the rider: the two read as one block.
        val nameIn = MinyaMotion.emphasizedEasing.transform(seg(t, 550f, 950f))
        val townIn = MinyaMotion.emphasizedEasing.transform(seg(t, 630f, 1030f))
        val nameOut = seg(t, SHRINK_FROM, SHRINK_FROM + 220f)
        OnYellow {
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .offset(y = -(roadBottom + RIDER_HEIGHT + 16.dp))
                    .fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Text(
                    appName,
                    style = TextStyle(fontFamily = MinyaTheme.typography.homeQuestion.fontFamily, fontWeight = FontWeight.Bold, fontSize = 44.sp),
                    color = MinyaTheme.colors.ink,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.graphicsLayer {
                        alpha = nameIn * (1f - nameOut)
                        translationY = (1f - nameIn) * 24.dp.toPx() - nameOut * 20.dp.toPx()
                    },
                )
                Text(
                    townName,
                    style = MinyaTheme.typography.body,
                    color = MinyaTheme.colors.ink2,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.graphicsLayer {
                        alpha = townIn * (1f - nameOut)
                        translationY = (1f - townIn) * 16.dp.toPx() - nameOut * 20.dp.toPx()
                    },
                )
            }
        }

        // The rider: rides in, brakes, hops, then rides up onto the next screen's road at its size there.
        val arrive = ARRIVE_EASING.transform(seg(t, 100f, ARRIVE_MS))
        val widthPx = with(density) { maxWidth.toPx() }
        val riding = t < ARRIVE_MS || t > SHRINK_FROM
        val bob = if (riding) sin(t / BOB_MS * 2f * PI.toFloat()) * 1.6f else 0f
        val brake = sin(seg(t, ARRIVE_MS - 120f, ARRIVE_MS + 160f) * PI.toFloat()) // 0..1..0 around the stop
        val hop = sin(seg(t, 950f, 1150f) * PI.toFloat())
        val scale = lerp(1f, SCENE_RIDER / RIDER_WIDTH, shrink)
        RiderIllustration(
            Modifier
                .align(Alignment.BottomCenter)
                .offset(y = -(roadBottom - 8.dp))
                .width(RIDER_WIDTH)
                .graphicsLayer {
                    transformOrigin = TransformOrigin(0.5f, 1f)
                    translationX = (1f - arrive) * widthPx * 0.75f
                    translationY = -hop * 6.dp.toPx()
                    scaleX = scale
                    scaleY = scale
                },
            wheelTurnDeg = -(arrive * 3f + shrink * 2f) * 360f,
            bob = bob,
            leanDeg = -3f * brake,
        )
    }
}

/** How fast the dashes run, as a share of full speed: steady while riding, almost still while he stands. */
private fun roadSpeed(t: Float): Float = when {
    t < 800f -> 1f
    t < 1_000f -> lerp(1f, 0.1f, seg(t, 800f, 1_000f))
    t < SHRINK_FROM -> 0.1f
    else -> lerp(0.1f, 1f, seg(t, SHRINK_FROM, SHRINK_FROM + 200f))
}

private fun seg(t: Float, from: Float, to: Float) = ((t - from) / (to - from)).coerceIn(0f, 1f)
private fun ease(x: Float) = MinyaMotion.standardEasing.transform(x)

private val ARRIVE_EASING = androidx.compose.animation.core.CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
private val RIDER_WIDTH = 196.dp
private val RIDER_HEIGHT = 196.dp * 150f / 240f
private val SCENE_RIDER = 150.dp
private const val ARRIVE_MS = 700f
private const val SHRINK_FROM = 1_150f
private const val SHRINK_TO = 1_600f
private const val FADE_FROM = 1_560f
private const val TOTAL_MS = 1_800f
private const val BOB_MS = 360f
private const val ROAD_PERIOD_MS = 600f
