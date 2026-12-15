package com.minyadelivery.customer

import android.content.Context
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.FoodIllustration
import com.minyadelivery.core.designsystem.components.GroceryIllustration
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SceneFloatingItem
import com.minyadelivery.core.designsystem.components.SceneHouse
import com.minyadelivery.core.designsystem.components.SceneReceipt
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneWritingNote
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.SetupProgress
import com.minyadelivery.core.designsystem.components.SetupSkip
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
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

    /** The notification question was shown during setup. */
    var notificationsAsked: Boolean
        get() = prefs.getBoolean("notifications_asked", false)
        set(value) = prefs.edit().putBoolean("notifications_asked", value).apply()

    /** The second and last time, after the first order. */
    var notificationsAskedAfterOrder: Boolean
        get() = prefs.getBoolean("notifications_asked_after_order", false)
        set(value) = prefs.edit().putBoolean("notifications_asked_after_order", value).apply()
}

private class IntroPage(val title: Int, val body: Int)

private val pages = listOf(
    IntroPage(R.string.intro_1_title, R.string.intro_1_body),
    IntroPage(R.string.intro_2_title, R.string.intro_2_body),
    IntroPage(R.string.intro_3_title, R.string.intro_3_body),
)

/** Where the rider stands on the road on each page: he rides from the right end to the customer's door. */
private val riderStops = floatArrayOf(1f, 0.68f, 0.56f)

/**
 * Three pages, once, before sign-in (design/setup). One yellow field stays put while the pages swipe under it: its
 * scene changes with the page (a note that writes itself, a receipt with its price, the customer's door) and the rider
 * rides along the road with the swipe. The bars fill as the pages go by; the button turns into "start" on the last one.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CustomerOnboarding(onDone: () -> Unit, modifier: Modifier = Modifier) {
    val pager = rememberPagerState { pages.size }
    val scope = rememberCoroutineScope()
    val colors = MinyaTheme.colors
    val last = pager.currentPage == pages.lastIndex
    val position = (pager.currentPage + pager.currentPageOffsetFraction).coerceIn(0f, pages.lastIndex.toFloat())

    Column(modifier.fillMaxSize().background(colors.bg).testTag("intro")) {
        SetupField(
            trailing = {
                SetupSkip(
                    stringResource(R.string.intro_skip),
                    onDone,
                    Modifier.graphicsLayer { alpha = 1f - (position - 1f).coerceIn(0f, 1f) }.testTag("intro_skip"),
                )
            },
        ) {
            // Each page's things fade and slide with the swipe; only the near ones are drawn.
            pages.indices.forEach { index ->
                val offset = (position - index).coerceIn(-1f, 1f)
                if (offset.absoluteValue < 1f) {
                    Box(
                        Modifier
                            .matchParentSize()
                            .graphicsLayer {
                                translationX = offset * size.width * 0.35f
                                alpha = 1f - offset.absoluteValue
                            },
                    ) {
                        when (index) {
                            0 -> {
                                SceneWritingNote(Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 40.dp, bottom = 40.dp))
                                SceneFloatingItem(Modifier.align(AbsoluteAlignment.TopLeft).padding(start = 150.dp, top = 2.dp)) { FoodIllustration(it) }
                                SceneFloatingItem(Modifier.align(AbsoluteAlignment.TopLeft).padding(start = 40.dp, top = 44.dp), shift = 0.45f) { GroceryIllustration(it) }
                            }
                            1 -> SceneReceipt(
                                price = stringResource(R.string.intro_sample_price),
                                modifier = Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 44.dp, bottom = 30.dp),
                            )
                            else -> SceneHouse(Modifier.align(AbsoluteAlignment.BottomLeft).padding(start = 22.dp, bottom = 28.dp))
                        }
                    }
                }
            }
            SceneRoad(moving = !last || pager.isScrollInProgress)
            SceneRider(position = riderAt(position))
        }

        HorizontalPager(state = pager, modifier = Modifier.weight(1f)) { index ->
            val offset = ((pager.currentPage - index) + pager.currentPageOffsetFraction).coerceIn(-1f, 1f)
            Column(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20)
                    .graphicsLayer { alpha = 1f - offset.absoluteValue },
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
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

        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
        ) {
            SetupProgress(position = position, count = pages.size)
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
        }
    }
}

/** The rider's place on the road between two pages' stops. */
private fun riderAt(position: Float): Float {
    val i = position.toInt().coerceIn(0, riderStops.lastIndex)
    val next = (i + 1).coerceAtMost(riderStops.lastIndex)
    val f = position - i
    return riderStops[i] + (riderStops[next] - riderStops[i]) * f
}
