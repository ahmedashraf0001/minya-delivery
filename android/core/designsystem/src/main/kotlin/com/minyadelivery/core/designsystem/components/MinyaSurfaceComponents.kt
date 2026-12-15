package com.minyadelivery.core.designsystem.components

import com.minyadelivery.core.designsystem.theme.OnYellow
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Approved Direction A yellow header field: warm yellow (#FFC629) with 24dp bottom corners,
 * ink text, optional top badge, and optional whole flat rider illustration (wheels never cut).
 * Adapts cleanly at 360dp width and 2.0x system font scale.
 */
@Composable
fun YellowHeaderField(
    badgeText: String,
    title: String,
    modifier: Modifier = Modifier,
    titleStyle: TextStyle = MinyaTheme.typography.screenQuestion,
    showBadgeDot: Boolean = true,
    showRider: Boolean = true,
    onBadgeClick: (() -> Unit)? = null,
    badgeModifier: Modifier = Modifier,
    trailingActionText: String? = null,
    onTrailingActionClick: (() -> Unit)? = null,
    trailingActionModifier: Modifier = Modifier,
    /** A small round action at the end of the top row, e.g. the notifications bell. */
    endAction: (@Composable () -> Unit)? = null,
) {
    val colors = MinyaTheme.colors
    val fontScale = LocalDensity.current.fontScale
    val isLargeFont = fontScale > 1.35f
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
                top = if (isLargeFont) MinyaSpacing.s12 else MinyaSpacing.s16,
                bottom = if (isLargeFont) MinyaSpacing.s12 else MinyaSpacing.s20,
            ),
        verticalArrangement = Arrangement.spacedBy(if (isLargeFont) MinyaSpacing.s8 else MinyaSpacing.s16),
    ) {
        OnYellow {
        @Suppress("NAME_SHADOWING") val colors = MinyaTheme.colors
        // Top bar: badge pill on warm yellow-press surface + optional trailing pill
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            val baseBadgeMod = badgeModifier
                .weight(1f, fill = false)
                .defaultMinSize(minHeight = if (onBadgeClick != null) MinyaSpacing.minTouchTarget else 0.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(colors.yellowPress)
                .let { m ->
                    if (onBadgeClick != null) m.clickable(role = Role.Button, onClick = onBadgeClick) else m
                }
                .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8)

            Row(
                modifier = baseBadgeMod,
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                if (showBadgeDot) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(colors.teal),
                    )
                }
                Text(
                    text = badgeText,
                    style = MinyaTheme.typography.secondary,
                    color = colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (!trailingActionText.isNullOrBlank() && onTrailingActionClick != null) {
                Box(
                    modifier = trailingActionModifier
                        .padding(start = MinyaSpacing.s8)
                        .defaultMinSize(minHeight = MinyaSpacing.minTouchTarget)
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.yellowPress)
                        .clickable(role = Role.Button, onClick = onTrailingActionClick)
                        .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = trailingActionText,
                        style = MinyaTheme.typography.secondary,
                        color = colors.ink,
                        maxLines = 1,
                    )
                }
            }
            if (endAction != null) {
                Box(Modifier.padding(start = MinyaSpacing.s8)) { endAction() }
            }
        }

        if (!showRider) {
            Text(
                text = title,
                style = titleStyle,
                color = colors.ink,
            )
        } else if (isLargeFont) {
            // Stack vertically with compact rider at large system fonts so text never crowds
            // the rider and content below stays visible above the fold.
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                Text(
                    text = title,
                    style = titleStyle,
                    color = colors.ink,
                )
                Box(
                    modifier = Modifier.fillMaxWidth(),
                    contentAlignment = Alignment.BottomEnd,
                ) {
                    RiderIllustration(
                        modifier = Modifier.width(104.dp),
                    )
                }
            }
        } else {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                Text(
                    text = title,
                    style = titleStyle,
                    color = colors.ink,
                    modifier = Modifier
                        .weight(1f)
                        .padding(bottom = MinyaSpacing.s8),
                )
                RiderIllustration(
                    modifier = Modifier.width(142.dp),
                )
            }
        }
    }
}
}

/**
 * The notifications bell on the yellow field: 48 round, with a red dot and the count when something is new.
 * [label] is what a screen reader says (it should include the count).
 */
@Composable
fun BellButton(unread: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    val ill = MinyaTheme.illustrationColors
    Box(
        modifier
            .size(MinyaSpacing.minTouchTarget)
            .clip(CircleShape)
            .background(colors.yellowPress)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.size(22.dp)) {
            val k = size.width / 24f
            val body = androidx.compose.ui.graphics.Path().apply {
                moveTo(12f * k, 3f * k)
                cubicTo(8.5f * k, 3f * k, 6f * k, 5.6f * k, 6f * k, 9f * k)
                lineTo(6f * k, 14f * k)
                lineTo(4f * k, 17f * k)
                lineTo(20f * k, 17f * k)
                lineTo(18f * k, 14f * k)
                lineTo(18f * k, 9f * k)
                cubicTo(18f * k, 5.6f * k, 15.5f * k, 3f * k, 12f * k, 3f * k)
                close()
            }
            drawPath(body, ill.ink)
            drawCircle(ill.ink, 2.2f * k, Offset(12f * k, 19.6f * k))
        }
        if (unread > 0) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 6.dp, end = 6.dp)
                    .defaultMinSize(minWidth = 16.dp, minHeight = 16.dp)
                    .clip(CircleShape)
                    .background(colors.red)
                    .padding(horizontal = 4.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (unread > 9) "9+" else unread.toString(),
                    style = MinyaTheme.typography.mapAttribution.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold),
                    color = colors.onPrimary,
                )
            }
        }
    }
}

enum class MessageTone {
    ERROR,
    OFFLINE,
}

/**
 * Concrete error or offline banner. Never relies on colour alone: pairs a distinct geometric
 * vector shape with bold title and actionable Egyptian Arabic guidance.
 */
@Composable
fun StatusMessageBanner(
    tone: MessageTone,
    title: String,
    body: String,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val shape = RoundedCornerShape(MinyaRadii.card)
    val bgColor = if (tone == MessageTone.ERROR) colors.redSoft else colors.tealSoft
    val borderColor = if (tone == MessageTone.ERROR) colors.red else colors.teal
    val titleColor = if (tone == MessageTone.ERROR) colors.red else colors.tealDark
    val iconColor = if (tone == MessageTone.ERROR) colors.red else colors.tealDark

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(bgColor)
            .border(1.5.dp, borderColor, shape)
            .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12),
        horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s12),
        verticalAlignment = Alignment.Top,
    ) {
        StatusGlyph(
            tone = tone,
            modifier = Modifier
                .padding(top = 2.dp)
                .size(26.dp),
        )

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
        ) {
            Text(
                text = title,
                style = MinyaTheme.typography.bodyBold,
                color = titleColor,
            )
            Text(
                text = body,
                style = MinyaTheme.typography.secondary,
                color = iconColor,
            )
        }
    }
}

@Composable
private fun StatusGlyph(
    tone: MessageTone,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val fg = if (tone == MessageTone.ERROR) colors.red else colors.tealDark
    val bg = colors.surface

    Canvas(modifier = modifier) {
        val r = size.minDimension / 2f
        val center = Offset(size.width / 2f, size.height / 2f)
        drawCircle(color = bg, radius = r, center = center)
        drawCircle(
            color = fg,
            radius = r - 1.5.dp.toPx(),
            center = center,
            style = androidx.compose.ui.graphics.drawscope.Stroke(width = 2.dp.toPx()),
        )
        if (tone == MessageTone.ERROR) {
            // Exclamation mark inside circle
            drawLine(
                color = fg,
                start = Offset(center.x, center.y - r * 0.42f),
                end = Offset(center.x, center.y + r * 0.12f),
                strokeWidth = 2.2.dp.toPx(),
                cap = StrokeCap.Round,
            )
            drawCircle(
                color = fg,
                radius = 1.5.dp.toPx(),
                center = Offset(center.x, center.y + r * 0.40f),
            )
        } else {
            // Slashed signal bar (offline glyph)
            drawLine(
                color = fg,
                start = Offset(center.x - r * 0.35f, center.y + r * 0.35f),
                end = Offset(center.x + r * 0.35f, center.y - r * 0.35f),
                strokeWidth = 2.2.dp.toPx(),
                cap = StrokeCap.Round,
            )
            drawCircle(
                color = fg,
                radius = 2.dp.toPx(),
                center = Offset(center.x + r * 0.28f, center.y + r * 0.28f),
            )
        }
    }
}
