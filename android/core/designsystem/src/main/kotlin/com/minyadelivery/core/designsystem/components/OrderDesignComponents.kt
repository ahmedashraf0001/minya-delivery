package com.minyadelivery.core.designsystem.components

import com.minyadelivery.core.designsystem.theme.OnYellow
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Yellow step header for the 3-step customer request flow (matches a-02a..a-02c).
 */
@Composable
fun YellowStepHeader(
    step: Int,
    totalSteps: Int,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    summaryText: String? = null,
    backButtonModifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val shape = RoundedCornerShape(
        bottomStart = MinyaRadii.yellowHeaderBottom,
        bottomEnd = MinyaRadii.yellowHeaderBottom,
    )

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.yellow)
            .statusBarsPadding()
            .padding(
                start = MinyaSpacing.screenMargin,
                end = MinyaSpacing.screenMargin,
                top = MinyaSpacing.s12,
                bottom = MinyaSpacing.s16,
            ),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        OnYellow {
        @Suppress("NAME_SHADOWING") val colors = MinyaTheme.colors
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        ) {
            // Back button (48x48dp touch target)
            Box(
                modifier = backButtonModifier
                    .size(MinyaSpacing.minTouchTarget)
                    .clip(RoundedCornerShape(MinyaRadii.control))
                    .background(colors.yellowPress)
                    .clickable(role = Role.Button, onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "→",
                    style = MinyaTheme.typography.titleButton,
                    color = colors.ink,
                )
            }

            // Progress segments
            Row(
                modifier = Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (i in 1..totalSteps) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(6.dp)
                            .clip(CircleShape)
                            .background(if (i <= step) colors.ink else colors.yellowPress),
                    )
                }
            }

            Text(
                text = "$step / $totalSteps",
                style = MinyaTheme.typography.secondaryTabular,
                color = colors.ink,
            )
        }

        if (!summaryText.isNullOrBlank()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(MinyaRadii.control))
                    .background(colors.bg)
                    .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12),
            ) {
                Text(
                    text = summaryText,
                    style = MinyaTheme.typography.secondary,
                    color = colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
}

/**
 * Simple top bar for secondary screens (Delivery Address list, Order Tracking). A tab's own screen (طلباتي, حسابي)
 * passes no [onBack]: it is a place, not a step, so it has no back arrow.
 */
@Composable
fun MinyaTopBar(
    title: String,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    trailingText: String? = null,
    backButtonModifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val isLargeFont = LocalDensity.current.fontScale > 1.35f
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(colors.bg)
            .statusBarsPadding()
            .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        if (onBack != null) {
            Box(
                modifier = backButtonModifier
                    .size(MinyaSpacing.minTouchTarget)
                    .clip(RoundedCornerShape(MinyaRadii.control))
                    .background(colors.paper)
                    .clickable(role = Role.Button, onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "→",
                    style = MinyaTheme.typography.titleButton,
                    color = colors.ink,
                )
            }
        }

        if (isLargeFont) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Text(
                    text = title,
                    style = MinyaTheme.typography.titleButton,
                    color = colors.ink,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!trailingText.isNullOrBlank()) {
                    Text(
                        text = trailingText,
                        style = MinyaTheme.typography.secondaryTabular,
                        color = colors.ink2,
                    )
                }
            }
        } else {
            Text(
                text = title,
                style = MinyaTheme.typography.titleButton,
                color = colors.ink,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )

            if (!trailingText.isNullOrBlank()) {
                Text(
                    text = trailingText,
                    style = MinyaTheme.typography.secondaryTabular,
                    color = colors.ink2,
                )
            }
        }
    }
}

/**
 * Chosen option uses teal (#0F5C5C) with white text and a tick; unselected uses warm paper (#F2EDE1).
 */
@Composable
fun SelectableOptionCard(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    enabled: Boolean = true,
) {
    val colors = MinyaTheme.colors
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val shape = RoundedCornerShape(MinyaRadii.card)

    val bg = when {
        selected -> colors.teal
        isPressed && enabled -> colors.paperPress
        else -> colors.paper
    }
    val fg = if (selected) colors.onTeal else colors.ink
    val subFg = if (selected) colors.tealSoft else colors.ink2

    Row(
        modifier = modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = MinyaSpacing.primaryButtonHeight)
            .clip(shape)
            .background(bg)
            .clickable(
                enabled = enabled,
                role = Role.RadioButton,
                interactionSource = interactionSource,
                indication = null,
                onClick = onClick,
            )
            .padding(horizontal = MinyaSpacing.s20, vertical = MinyaSpacing.s16),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            Text(
                text = text,
                style = MinyaTheme.typography.titleButton,
                color = fg,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MinyaTheme.typography.secondary,
                    color = subFg,
                )
            }
        }
        if (selected) {
            Text(
                text = "✓",
                style = MinyaTheme.typography.titleButton,
                color = colors.onTeal,
            )
        }
    }
}

/**
 * Large paper multi-line text area matching Direction A (a-02a).
 */
@Composable
fun MinyaMultilineTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    maxChars: Int,
    modifier: Modifier = Modifier,
    inputModifier: Modifier = Modifier,
    minHeight: Dp = 168.dp,
    enabled: Boolean = true,
) {
    val colors = MinyaTheme.colors
    var isFocused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(MinyaRadii.card)
    val bg = if (isFocused) colors.surface else colors.paper

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = minHeight)
                .clip(shape)
                .background(bg)
                .let { mod ->
                    if (isFocused) mod.border(2.dp, colors.teal, shape) else mod
                }
                .padding(MinyaSpacing.s20),
        ) {
            BasicTextField(
                value = value,
                onValueChange = { updated ->
                    if (updated.length <= maxChars) {
                        onValueChange(updated)
                    } else {
                        onValueChange(updated.take(maxChars))
                    }
                },
                enabled = enabled,
                textStyle = MinyaTheme.typography.body.copy(color = colors.ink),
                cursorBrush = SolidColor(colors.teal),
                modifier = inputModifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = minHeight - 40.dp)
                    .onFocusChanged { isFocused = it.isFocused },
                decorationBox = { innerTextField ->
                    if (value.isEmpty()) {
                        Text(
                            text = placeholder,
                            style = MinyaTheme.typography.body,
                            color = colors.ink2,
                        )
                    }
                    innerTextField()
                },
            )
        }

        Text(
            text = "${value.length} / $maxChars",
            style = MinyaTheme.typography.secondaryTabular,
            color = colors.ink2,
        )
    }
}

enum class StateBadgeTone {
    YELLOW,
    TEAL,
    PAPER,
    RED,
}

/**
 * State pill pairing shape dot + label (never colour alone, per VISUAL_RULES).
 */
@Composable
fun StateBadge(
    label: String,
    tone: StateBadgeTone,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val bg = when (tone) {
        StateBadgeTone.YELLOW -> colors.yellow
        StateBadgeTone.TEAL -> colors.tealSoft
        StateBadgeTone.PAPER -> colors.paper
        StateBadgeTone.RED -> colors.redSoft
    }
    val fg = when (tone) {
        StateBadgeTone.YELLOW -> colors.onYellow
        StateBadgeTone.TEAL -> colors.tealDark
        StateBadgeTone.PAPER -> colors.ink
        StateBadgeTone.RED -> colors.red
    }
    val dot = when (tone) {
        StateBadgeTone.YELLOW -> colors.onYellow
        StateBadgeTone.TEAL -> colors.teal
        StateBadgeTone.PAPER -> colors.ink2
        StateBadgeTone.RED -> colors.red
    }

    Row(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
    ) {
        Box(
            modifier = Modifier
                .size(8.dp)
                .clip(CircleShape)
                .background(dot),
        )
        Text(
            text = label,
            style = MinyaTheme.typography.secondary,
            color = fg,
        )
    }
}

/**
 * Floating control over the map (shadows are allowed ONLY under things that float over the map).
 */
@Composable
fun FloatingMapControl(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = MinyaTheme.colors
    val shape = RoundedCornerShape(MinyaRadii.control)
    Box(
        modifier = modifier
            .shadow(elevation = 6.dp, shape = shape, clip = false)
            .defaultMinSize(minHeight = MinyaSpacing.minTouchTarget)
            .clip(shape)
            .background(colors.surface)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MinyaTheme.typography.bodyBold,
            color = colors.ink,
        )
    }
}

/**
 * Light teal action button (matches "اطلب تاني" and "صورة مرفقة" in Direction A).
 */
@Composable
fun TealSoftButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = MinyaTheme.colors
    val shape = RoundedCornerShape(MinyaRadii.control)
    Box(
        modifier = modifier
            .defaultMinSize(minHeight = MinyaSpacing.minTouchTarget)
            .clip(shape)
            .background(colors.tealSoft)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MinyaTheme.typography.bodyBold,
            color = colors.tealDark,
        )
    }
}
