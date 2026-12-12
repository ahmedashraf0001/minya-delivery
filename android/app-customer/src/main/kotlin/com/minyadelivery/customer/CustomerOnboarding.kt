package com.minyadelivery.customer

import android.content.Context
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.RidingRider
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.SpotIllustration
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.designsystem.theme.OnYellow
import com.minyadelivery.core.designsystem.theme.ThemeChoice
import kotlinx.coroutines.launch
import kotlin.math.absoluteValue

/** Small choices kept on the phone: whether the introduction was seen, and the theme. */
class AppPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("minya_app", Context.MODE_PRIVATE)

    var introSeen: Boolean
        get() = prefs.getBoolean("intro_seen", false)
        set(value) = prefs.edit().putBoolean("intro_seen", value).apply()

    var theme: ThemeChoice
        get() = runCatching { ThemeChoice.valueOf(prefs.getString("theme", null) ?: "") }.getOrDefault(ThemeChoice.SYSTEM)
        set(value) = prefs.edit().putString("theme", value.name).apply()

    /** The notification question was shown once (after the first order). */
    var notificationsAsked: Boolean
        get() = prefs.getBoolean("notifications_asked", false)
        set(value) = prefs.edit().putBoolean("notifications_asked", value).apply()
}

private class IntroPage(val title: Int, val body: Int)

private val pages = listOf(
    IntroPage(R.string.intro_1_title, R.string.intro_1_body),
    IntroPage(R.string.intro_2_title, R.string.intro_2_body),
    IntroPage(R.string.intro_3_title, R.string.intro_3_body),
)

/**
 * Three pages, once, before sign-in. The pictures move slower than the page (depth), the dots stretch
 * into the current page, and the button turns into "start" on the last one.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CustomerOnboarding(onDone: () -> Unit, modifier: Modifier = Modifier) {
    val pager = rememberPagerState { pages.size }
    val scope = rememberCoroutineScope()
    val colors = MinyaTheme.colors
    val last = pager.currentPage == pages.lastIndex

    Column(modifier.fillMaxSize().background(colors.bg).testTag("intro")) {
        HorizontalPager(state = pager, modifier = Modifier.weight(1f)) { index ->
            val offset = pageOffset(pager, index)
            Column(Modifier.fillMaxSize()) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .weight(1.1f)
                        .clip(RoundedCornerShape(bottomStart = MinyaRadii.yellowHeaderBottom, bottomEnd = MinyaRadii.yellowHeaderBottom))
                        .background(colors.yellow)
                        .statusBarsPadding(),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    OnYellow {
                        Box(
                            Modifier
                                .padding(bottom = MinyaSpacing.s24)
                                .graphicsLayer {
                                    // The picture lags behind the page and shrinks a little as it leaves.
                                    translationX = offset * size.width * 0.45f
                                    val s = 1f - offset.absoluteValue * 0.15f
                                    scaleX = s
                                    scaleY = s
                                    alpha = 1f - offset.absoluteValue * 0.6f
                                },
                        ) {
                            when (index) {
                                0 -> SpotIllustration(Spot.BAG, size = 200.dp)
                                1 -> SpotIllustration(Spot.RECEIPT, size = 200.dp)
                                else -> RidingRider(width = 230.dp)
                            }
                        }
                    }
                }
                Column(
                    Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s24)
                        .graphicsLayer {
                            translationX = offset * size.width * 0.15f
                            alpha = 1f - offset.absoluteValue
                        },
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                ) {
                    Text(
                        stringResource(pages[index].title),
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(stringResource(pages[index].body), style = MinyaTheme.typography.body, color = colors.ink2)
                }
            }
        }

        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            Dots(pager)
            AnimatedContent(
                targetState = last,
                transitionSpec = { fadeIn(tween(MinyaMotion.durationSmallMs)) togetherWith fadeOut(tween(MinyaMotion.durationSmallMs)) },
                label = "intro_cta",
            ) { isLast ->
                PrimaryButton(
                    text = stringResource(if (isLast) R.string.intro_start else R.string.intro_next),
                    onClick = { if (isLast) onDone() else scope.launch { pager.animateScrollToPage(pager.currentPage + 1) } },
                    modifier = Modifier.fillMaxWidth().testTag("intro_next"),
                )
            }
            TextLinkButton(
                stringResource(R.string.intro_skip),
                onDone,
                Modifier
                    .fillMaxWidth()
                    .graphicsLayer { alpha = if (last) 0f else 1f }
                    .testTag("intro_skip"),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
private fun pageOffset(pager: PagerState, index: Int): Float =
    ((pager.currentPage - index) + pager.currentPageOffsetFraction).coerceIn(-1f, 1f)

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Dots(pager: PagerState) {
    val colors = MinyaTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(pages.size) { i ->
            val near = 1f - pageOffset(pager, i).absoluteValue
            val width by animateDpAsState(8.dp + 16.dp * near, tween(0), label = "dot")
            Box(
                Modifier
                    .height(8.dp)
                    .width(width)
                    .clip(RoundedCornerShape(4.dp))
                    .background(if (near > 0.5f) colors.ink else colors.paperPress),
            )
        }
    }
}
