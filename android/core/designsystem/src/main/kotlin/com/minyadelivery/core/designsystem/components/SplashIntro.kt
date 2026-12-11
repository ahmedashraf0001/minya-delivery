package com.minyadelivery.core.designsystem.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.designsystem.theme.OnYellow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The opening: the system's yellow first frame stays, the rider rides in from the right and slows to a stop,
 * the name rises under him, then he rides off to the left and the yellow lifts away over the app.
 * About 1.6 s; a tap does not skip it (it is short). With the phone's animations off: 300 ms, then gone.
 */
@Composable
fun SplashIntro(
    appName: String,
    townName: String,
    onFinished: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val still = MinyaTheme.reducedMotion
    val riderX = remember { Animatable(if (still) 0f else 1f) } // 1 = off the right edge, 0 = centre, -1 = off left
    val name = remember { Animatable(if (still) 1f else 0f) }
    val lift = remember { Animatable(0f) } // 0 = covers the screen, 1 = gone above

    LaunchedEffect(Unit) {
        if (still) {
            delay(300)
            onFinished()
            return@LaunchedEffect
        }
        coroutineScope {
            launch { riderX.animateTo(0f, tween(ARRIVE_MS, easing = MinyaMotion.emphasizedEasing)) }
            launch { name.animateTo(1f, tween(NAME_MS, delayMillis = ARRIVE_MS - 260, easing = MinyaMotion.emphasizedEasing)) }
        }
        delay(HOLD_MS)
        coroutineScope {
            launch { riderX.animateTo(-1f, tween(LEAVE_MS, easing = MinyaMotion.exitEasing)) }
            launch { lift.animateTo(1f, tween(LIFT_MS, delayMillis = 140, easing = MinyaMotion.emphasizedEasing)) }
        }
        onFinished()
    }

    BoxWithConstraints(
        modifier
            .fillMaxSize()
            .graphicsLayer { translationY = -lift.value * size.height }
            .background(colors.yellow)
            .semantics { contentDescription = "$appName · $townName" }
            .testTag("splash"),
    ) {
        val widthPx = with(LocalDensity.current) { maxWidth.toPx() }
        OnYellow {
            Column(
                Modifier.align(Alignment.Center).padding(bottom = 120.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Text(
                    appName,
                    style = TextStyle(fontFamily = MinyaTheme.typography.homeQuestion.fontFamily, fontWeight = FontWeight.Bold, fontSize = 52.sp),
                    color = MinyaTheme.colors.ink,
                    modifier = Modifier.graphicsLayer {
                        alpha = name.value
                        translationY = (1f - name.value) * 28.dp.toPx()
                    },
                )
                Text(
                    townName,
                    style = MinyaTheme.typography.body,
                    color = MinyaTheme.colors.ink2,
                    modifier = Modifier.graphicsLayer {
                        alpha = name.value
                        translationY = (1f - name.value) * 16.dp.toPx()
                    },
                )
            }
        }
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 72.dp)
                .graphicsLayer { translationX = riderX.value * widthPx * 0.75f },
        ) {
            RidingRider(width = 210.dp)
        }
    }
}

private const val ARRIVE_MS = 700
private const val NAME_MS = 520
private const val HOLD_MS = 360L
private const val LEAVE_MS = 520
private const val LIFT_MS = 520
