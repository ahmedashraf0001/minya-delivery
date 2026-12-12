package com.minyadelivery.feature.order

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.RatingTag
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** The rating card's buttons; null hides the card (tests, orders not delivered). */
class RatingActions(
    val onStars: (Int) -> Unit,
    val onTag: (RatingTag) -> Unit,
    val onSend: () -> Unit,
)

/**
 * The rating question: five stars that pop when chosen, tags, and send. Once sent it turns into a thank-you.
 * The stars run left to right like numbers.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RatingCard(state: OrderDetailUiState, actions: RatingActions, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    AnimatedContent(
        targetState = state.rating != null,
        transitionSpec = { (fadeIn(tween(MinyaMotion.durationLargeMs)) + scaleIn(initialScale = 0.96f)) togetherWith fadeOut(tween(MinyaMotion.durationSmallMs)) },
        label = "rating",
        modifier = modifier,
    ) { rated ->
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(MinyaRadii.card))
                .background(colors.paper)
                .padding(MinyaSpacing.s20)
                .testTag(if (rated) "rating_thanks" else "rating_card"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            if (rated) {
                Text(stringResource(R.string.rating_thanks), style = MinyaTheme.typography.titleButton, color = colors.ink)
                Stars(state.rating?.stars ?: 0, onStars = null)
                return@Column
            }
            Text(stringResource(R.string.rating_question), style = MinyaTheme.typography.titleButton, color = colors.ink, modifier = Modifier.riseIn(0))
            Stars(state.ratingStars, onStars = actions.onStars, modifier = Modifier.riseIn(1))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                modifier = Modifier.riseIn(2),
            ) {
                RatingTag.entries.forEach { tag -> TagChip(tag, tag in state.ratingTags) { actions.onTag(tag) } }
            }
            if (state.ratingFailed) {
                Text(stringResource(R.string.rating_failed), style = MinyaTheme.typography.secondary, color = colors.red)
            }
            PrimaryButton(
                text = stringResource(R.string.rating_send),
                onClick = actions.onSend,
                enabled = state.ratingStars > 0,
                loading = state.isSendingRating,
                modifier = Modifier.fillMaxWidth().riseIn(3).testTag("rating_send"),
            )
        }
    }
}

@Composable
private fun Stars(stars: Int, onStars: ((Int) -> Unit)?, modifier: Modifier = Modifier) {
    androidx.compose.runtime.CompositionLocalProvider(
        androidx.compose.ui.platform.LocalLayoutDirection provides androidx.compose.ui.unit.LayoutDirection.Ltr,
    ) {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            for (n in 1..5) {
                val on = n <= stars
                // A chosen star pops: grows past its size and settles back.
                val scale by animateFloatAsState(
                    if (on) 1f else 0.86f,
                    spring(dampingRatio = 0.35f, stiffness = Spring.StiffnessMedium),
                    label = "star",
                )
                val fill by animateColorAsState(if (on) MinyaTheme.colors.yellow else MinyaTheme.colors.ink2.copy(alpha = 0.32f), tween(MinyaMotion.durationSmallMs), label = "star_fill")
                val label = pluralStringResource(R.plurals.rating_stars_cd, n, n)
                Box(
                    Modifier
                        .size(48.dp)
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                        }
                        .then(
                            if (onStars != null) {
                                Modifier
                                    .clickable(role = Role.RadioButton) { onStars(n) }
                                    .semantics {
                                        contentDescription = label
                                        selected = n == stars
                                    }
                            } else {
                                Modifier
                            },
                        )
                        .testTag("rating_star_$n"),
                    contentAlignment = Alignment.Center,
                ) {
                    Canvas(Modifier.size(40.dp)) {
                        val r = size.minDimension / 2
                        val inner = r * 0.45f
                        val c = Offset(size.width / 2, size.height / 2 + r * 0.06f)
                        val path = Path()
                        for (i in 0 until 10) {
                            val radius = if (i % 2 == 0) r else inner
                            val a = -PI / 2 + i * PI / 5
                            val p = Offset(c.x + (radius * cos(a)).toFloat(), c.y + (radius * sin(a)).toFloat())
                            if (i == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y)
                        }
                        path.close()
                        drawPath(path, fill)
                    }
                }
            }
        }
    }
}

@Composable
private fun TagChip(tag: RatingTag, on: Boolean, onClick: () -> Unit) {
    val colors = MinyaTheme.colors
    val bg by animateColorAsState(if (on) colors.teal else colors.surface, tween(MinyaMotion.durationSmallMs), label = "chip")
    val fg by animateColorAsState(if (on) colors.onTeal else colors.ink, tween(MinyaMotion.durationSmallMs), label = "chip_text")
    Box(
        Modifier
            .heightIn(min = 40.dp)
            .clip(RoundedCornerShape(MinyaRadii.control))
            .background(bg)
            .clickable(role = Role.Checkbox, onClick = onClick)
            .semantics { selected = on }
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s8)
            .testTag("rating_tag_${tag.wire}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            (if (on) "✓ " else "") + stringResource(
                when (tag) {
                    RatingTag.FAST -> R.string.rating_tag_fast
                    RatingTag.POLITE -> R.string.rating_tag_polite
                    RatingTag.FAIR_PRICE -> R.string.rating_tag_fair_price
                    RatingTag.PROBLEM -> R.string.rating_tag_problem
                },
            ),
            style = MinyaTheme.typography.secondary,
            color = fg,
        )
    }
}
