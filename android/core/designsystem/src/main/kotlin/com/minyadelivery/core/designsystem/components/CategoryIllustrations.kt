package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Five flat cut-out category illustrations translated faithfully from
 * design/explore/src/illustrations.js (112x112 viewBox, Direction A sunlit palette).
 */

@Composable
fun FoodIllustration(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    Canvas(modifier = modifier.aspectRatio(1f)) {
        val sx = size.width / 112f
        val sy = size.height / 112f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            // Paper bakery wrap behind
            drawPath(
                Path().apply {
                    moveTo(56f, 18f); lineTo(98f, 28f); lineTo(88f, 94f); lineTo(46f, 86f); close()
                },
                color = c.paper,
            )
            drawPath(
                Path().apply {
                    moveTo(78f, 23f); lineTo(98f, 28f); lineTo(88f, 94f); lineTo(68f, 90f); close()
                },
                color = c.paperShade,
            )
            drawLine(
                color = c.accent,
                start = Offset(59f, 34f),
                end = Offset(91f, 41f),
                strokeWidth = 5f,
                cap = StrokeCap.Round,
            )
            // Bottom Baladi Loaf
            drawOval(color = c.breadDark, topLeft = Offset(14f, 58f), size = Size(68f, 36f))
            drawOval(color = c.bread, topLeft = Offset(14f, 56f), size = Size(64f, 32f))
            // Top Baladi Loaf
            drawOval(color = c.breadDark, topLeft = Offset(19f, 38f), size = Size(66f, 36f))
            drawOval(color = c.breadHi, topLeft = Offset(19f, 37f), size = Size(62f, 30f))
            // Crust score marks
            drawPath(
                Path().apply {
                    moveTo(36f, 47f)
                    cubicTo(44f, 45f, 54f, 45f, 62f, 48f)
                },
                color = c.breadDark,
                style = Stroke(width = 3f, cap = StrokeCap.Round),
            )
            drawPath(
                Path().apply {
                    moveTo(32f, 54f)
                    cubicTo(42f, 52f, 54f, 53f, 66f, 56f)
                },
                color = c.breadDark,
                style = Stroke(width = 2.5f, cap = StrokeCap.Round),
            )
            // Sesame accents
            drawCircle(color = c.paper, radius = 2.2f, center = Offset(42f, 49f))
            drawCircle(color = c.paper, radius = 2f, center = Offset(56f, 49f))
            drawCircle(color = c.paper, radius = 2f, center = Offset(49f, 56f))
        }
    }
}

@Composable
fun GroceryIllustration(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    Canvas(modifier = modifier.aspectRatio(1f)) {
        val sx = size.width / 112f
        val sy = size.height / 112f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            // Peeking milk bottle
            drawPath(
                Path().apply {
                    moveTo(62f, 24f); lineTo(76f, 24f); lineTo(79f, 34f)
                    lineTo(79f, 56f); lineTo(59f, 56f); lineTo(59f, 34f); close()
                },
                color = c.paper,
            )
            drawRoundRect(
                color = c.accent,
                topLeft = Offset(61f, 18f),
                size = Size(16f, 7f),
                cornerRadius = CornerRadius(3f, 3f),
            )
            // Peeking greens
            drawPath(
                Path().apply {
                    moveTo(34f, 48f)
                    cubicTo(24f, 34f, 28f, 18f, 42f, 20f)
                    cubicTo(48f, 28f, 48f, 40f, 44f, 50f)
                    close()
                },
                color = c.leaf,
            )
            drawPath(
                Path().apply {
                    moveTo(44f, 48f)
                    cubicTo(42f, 30f, 52f, 16f, 62f, 24f)
                    cubicTo(64f, 34f, 58f, 44f, 52f, 50f)
                    close()
                },
                color = c.leafHi,
            )
            // Citrus peeking
            drawCircle(color = c.accent, radius = 11f, center = Offset(38f, 48f))
            // Market bag body
            drawPath(
                Path().apply {
                    moveTo(22f, 48f); lineTo(88f, 48f); lineTo(93f, 98f)
                    cubicTo(93f, 102f, 90f, 105f, 86f, 105f)
                    lineTo(24f, 105f)
                    cubicTo(20f, 105f, 17f, 102f, 17f, 98f)
                    close()
                },
                color = c.bag,
            )
            drawPath(
                Path().apply {
                    moveTo(70f, 48f); lineTo(88f, 48f); lineTo(93f, 98f)
                    cubicTo(93f, 102f, 90f, 105f, 86f, 105f)
                    lineTo(72f, 105f)
                    close()
                },
                color = c.bagShade,
            )
            // Folded cuff & handles
            drawRoundRect(
                color = c.bagHi,
                topLeft = Offset(20f, 46f),
                size = Size(70f, 12f),
                cornerRadius = CornerRadius(4f, 4f),
            )
            drawPath(
                Path().apply {
                    moveTo(41f, 46f)
                    cubicTo(41f, 34f, 69f, 34f, 69f, 46f)
                },
                color = c.ink,
                style = Stroke(width = 4.5f, cap = StrokeCap.Round),
            )
            // Label band
            drawRoundRect(
                color = c.paper,
                topLeft = Offset(31f, 68f),
                size = Size(32f, 14f),
                cornerRadius = CornerRadius(4f, 4f),
            )
        }
    }
}

@Composable
fun PartsIllustration(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    Canvas(modifier = modifier.aspectRatio(1f)) {
        val sx = size.width / 112f
        val sy = size.height / 112f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            // Spanner behind
            drawLine(
                color = c.metal,
                start = Offset(24f, 88f),
                end = Offset(78f, 28f),
                strokeWidth = 11f,
                cap = StrokeCap.Round,
            )
            drawCircle(color = c.metal, radius = 11f, center = Offset(82f, 24f))
            drawCircle(color = c.cutout, radius = 5f, center = Offset(85f, 21f))
            // Oil filter canister
            drawRoundRect(
                color = c.ink,
                topLeft = Offset(22f, 34f),
                size = Size(44f, 62f),
                cornerRadius = CornerRadius(10f, 10f),
            )
            drawPath(
                Path().apply {
                    moveTo(22f, 44f)
                    cubicTo(22f, 38f, 26f, 34f, 32f, 34f)
                    lineTo(40f, 34f); lineTo(40f, 96f); lineTo(32f, 96f)
                    cubicTo(26f, 96f, 22f, 92f, 22f, 86f)
                    close()
                },
                color = c.body,
            )
            drawRect(color = c.accent, topLeft = Offset(22f, 54f), size = Size(44f, 18f))
            drawRoundRect(
                color = c.metal,
                topLeft = Offset(28f, 26f),
                size = Size(32f, 10f),
                cornerRadius = CornerRadius(4f, 4f),
            )
            drawRoundRect(
                color = c.ink,
                topLeft = Offset(38f, 22f),
                size = Size(12f, 6f),
                cornerRadius = CornerRadius(2f, 2f),
            )
            // Spark plug
            drawRoundRect(
                color = c.paper,
                topLeft = Offset(74f, 42f),
                size = Size(16f, 30f),
                cornerRadius = CornerRadius(5f, 5f),
            )
            drawLine(color = c.metalDark, start = Offset(74f, 52f), end = Offset(90f, 52f), strokeWidth = 2.5f)
            drawLine(color = c.metalDark, start = Offset(74f, 58f), end = Offset(90f, 58f), strokeWidth = 2.5f)
            drawRoundRect(
                color = c.metal,
                topLeft = Offset(72f, 72f),
                size = Size(20f, 12f),
                cornerRadius = CornerRadius(3f, 3f),
            )
            drawRoundRect(
                color = c.metalDark,
                topLeft = Offset(76f, 84f),
                size = Size(12f, 12f),
                cornerRadius = CornerRadius(2f, 2f),
            )
            drawRoundRect(
                color = c.metal,
                topLeft = Offset(79f, 34f),
                size = Size(6f, 9f),
                cornerRadius = CornerRadius(2f, 2f),
            )
        }
    }
}

@Composable
fun PapersIllustration(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    Canvas(modifier = modifier.aspectRatio(1f)) {
        val sx = size.width / 112f
        val sy = size.height / 112f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            // Back folder tab
            drawPath(
                Path().apply {
                    moveTo(22f, 24f); lineTo(54f, 24f); lineTo(62f, 34f); lineTo(92f, 34f)
                    cubicTo(96f, 34f, 98f, 37f, 98f, 41f); lineTo(98f, 92f)
                    cubicTo(98f, 96f, 95f, 99f, 91f, 99f); lineTo(24f, 99f)
                    cubicTo(20f, 99f, 17f, 96f, 17f, 92f); lineTo(17f, 30f)
                    cubicTo(17f, 26f, 19f, 24f, 22f, 24f); close()
                },
                color = c.body,
            )
            // Document sheet
            drawRoundRect(
                color = c.paper,
                topLeft = Offset(28f, 20f),
                size = Size(54f, 62f),
                cornerRadius = CornerRadius(6f, 6f),
            )
            drawLine(c.metalDark, Offset(38f, 35f), Offset(70f, 35f), strokeWidth = 4f, cap = StrokeCap.Round)
            drawLine(c.metalDark, Offset(38f, 46f), Offset(64f, 46f), strokeWidth = 4f, cap = StrokeCap.Round)
            drawLine(c.metalDark, Offset(38f, 57f), Offset(56f, 57f), strokeWidth = 4f, cap = StrokeCap.Round)
            drawCircle(color = c.accent, radius = 7f, center = Offset(67f, 56f))
            // Front folder pocket
            drawPath(
                Path().apply {
                    moveTo(17f, 50f); lineTo(98f, 50f); lineTo(98f, 91f)
                    cubicTo(98f, 96f, 94f, 99f, 89f, 99f); lineTo(26f, 99f)
                    cubicTo(21f, 99f, 17f, 96f, 17f, 91f); close()
                },
                color = c.bodyHi,
            )
            drawPath(
                Path().apply {
                    moveTo(74f, 50f); lineTo(98f, 50f); lineTo(98f, 91f)
                    cubicTo(98f, 96f, 94f, 99f, 89f, 99f); lineTo(74f, 99f); close()
                },
                color = c.body,
            )
            // Pen
            drawLine(c.ink, Offset(62f, 86f), Offset(96f, 40f), strokeWidth = 9f, cap = StrokeCap.Round)
            drawLine(c.accent, Offset(62f, 86f), Offset(72f, 72f), strokeWidth = 9f, cap = StrokeCap.Round)
        }
    }
}

@Composable
fun OtherIllustration(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    Canvas(modifier = modifier.aspectRatio(1f)) {
        val sx = size.width / 112f
        val sy = size.height / 112f
        withTransform({ scale(sx, sy, Offset.Zero) }) {
            // Box top
            drawPath(
                Path().apply {
                    moveTo(20f, 42f); lineTo(56f, 26f); lineTo(94f, 42f); lineTo(58f, 58f); close()
                },
                color = c.bagHi,
            )
            // Box left face
            drawPath(
                Path().apply {
                    moveTo(20f, 42f); lineTo(58f, 58f); lineTo(58f, 98f); lineTo(20f, 82f); close()
                },
                color = c.bag,
            )
            // Box right face
            drawPath(
                Path().apply {
                    moveTo(58f, 58f); lineTo(94f, 42f); lineTo(94f, 82f); lineTo(58f, 98f); close()
                },
                color = c.bagShade,
            )
            // Sealing tape
            drawPath(
                Path().apply {
                    moveTo(36f, 35f); lineTo(74f, 51f); lineTo(74f, 66f)
                    lineTo(64f, 70f); lineTo(64f, 55f); lineTo(26f, 39f); close()
                },
                color = c.accent,
            )
            // Shipping label
            drawPath(
                Path().apply {
                    moveTo(28f, 56f); lineTo(48f, 64f); lineTo(48f, 78f); lineTo(28f, 70f); close()
                },
                color = c.paper,
            )
            // Twine bow
            drawPath(
                Path().apply {
                    moveTo(46f, 34f)
                    cubicTo(42f, 22f, 54f, 20f, 56f, 32f)
                    cubicTo(60f, 20f, 72f, 22f, 66f, 34f)
                },
                color = c.ink,
                style = Stroke(width = 3.5f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
        }
    }
}
