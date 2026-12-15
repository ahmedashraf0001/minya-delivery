package com.minyadelivery.core.designsystem.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Tactile primary button: ink ground with white text, 56dp height, and a 3dp darker lip
 * underneath that closes cleanly when pressed.
 */
@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    /** Drawn before the text when not loading, e.g. Google's mark. */
    leading: (@Composable () -> Unit)? = null,
) {
    val colors = MinyaTheme.colors
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val interactive = enabled && !loading
    val lipHeight = MinyaSpacing.primaryButtonLip
    val faceOffsetY by animateDpAsState(
        targetValue = if (isPressed && interactive) lipHeight else 0.dp,
        animationSpec = tween(durationMillis = 120, easing = MinyaMotion.standardEasing),
        label = "primaryButtonLip",
    )
    val shape = RoundedCornerShape(MinyaRadii.control)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .alpha(if (enabled || loading) 1f else 0.42f)
            .clickable(
                enabled = interactive,
                role = Role.Button,
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick,
            ),
    ) {
        // Underlying 3dp darker lip
        Box(
            modifier = Modifier
                .matchParentSize()
                .padding(top = lipHeight)
                .clip(shape)
                .background(colors.primaryLip),
        )

        // Raised button face that depresses onto the lip
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = lipHeight)
                .offset(y = faceOffsetY)
                .defaultMinSize(minHeight = MinyaSpacing.primaryButtonHeight)
                .clip(shape)
                .background(if (isPressed && interactive) colors.primaryPress else colors.ink)
                .padding(horizontal = MinyaSpacing.s20, vertical = MinyaSpacing.s12),
            contentAlignment = Alignment.Center,
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (loading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        color = colors.onPrimary,
                        strokeWidth = 2.5.dp,
                    )
                } else {
                    leading?.invoke()
                }
                Text(
                    text = text,
                    style = MinyaTheme.typography.titleButton,
                    color = colors.onPrimary,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/**
 * Secondary button on warm paper ground (#F2EDE1 -> #E6DFCE on press).
 * Destructive/decline actions use red text (#B91C1C) on paper, per VISUAL_RULES.
 */
@Composable
fun SecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
) {
    val colors = MinyaTheme.colors
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val shape = RoundedCornerShape(MinyaRadii.control)
    val bgColor = if (isPressed && enabled) colors.paperPress else colors.paper
    val textColor = if (destructive) colors.red else colors.ink

    Box(
        modifier = modifier
            .alpha(if (enabled) 1f else 0.45f)
            .defaultMinSize(minHeight = MinyaSpacing.minTouchTarget)
            .clip(shape)
            .background(bgColor)
            .clickable(
                enabled = enabled,
                role = Role.Button,
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick,
            )
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MinyaTheme.typography.bodyBold,
            color = textColor,
            textAlign = TextAlign.Center,
        )
    }
}
