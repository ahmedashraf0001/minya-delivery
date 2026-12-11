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
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.withTransform
import com.minyadelivery.core.designsystem.theme.MinyaTheme

/**
 * Flat cut-out delivery motorcycle and rider vector from design/explore/src/illustrations.js
 * (`riderMotoSide`, Direction A sunlit palette on yellow header).
 * Drawn whole inside a 240x150 viewBox so wheels are never clipped.
 */
@Composable
fun RiderIllustration(
    modifier: Modifier = Modifier,
    /** Turn of the wheels in degrees; the spokes show it. */
    wheelTurnDeg: Float = 0f,
    /** Up-down of bike and rider over the wheels, in viewBox units (about -2..2). */
    bob: Float = 0f,
    /** Sideways lean of bike and rider, in degrees, around the rear wheel. */
    leanDeg: Float = 0f,
) {
    val c = MinyaTheme.illustrationColors

    Canvas(
        modifier = modifier.aspectRatio(240f / 150f),
    ) {
        val sx = size.width / 240f
        val sy = size.height / 150f

        withTransform({ scale(scaleX = sx, scaleY = sy, pivot = Offset.Zero) }) {
            // Ground contact shadow
            drawOval(
                color = c.shadow,
                topLeft = Offset(122f - 86f, 134f - 8f),
                size = Size(172f, 16f),
            )

            // Wheels (cx=172 and 62, cy=108, r=24/14/6), with three spokes so turning shows.
            for (cx in floatArrayOf(172f, 62f)) {
                val center = Offset(cx, 108f)
                drawCircle(color = c.ink, radius = 24f, center = center)
                drawCircle(color = c.metal, radius = 14f, center = center)
                rotate(wheelTurnDeg, pivot = center) {
                    for (k in 0 until 3) {
                        rotate(k * 120f, pivot = center) {
                            drawLine(c.metalDark, center, Offset(cx, 108f - 13f), strokeWidth = 3.5f, cap = StrokeCap.Round)
                        }
                    }
                }
                drawCircle(color = c.ink, radius = 6f, center = center)
            }

            withTransform({
                translate(top = bob)
                rotate(leanDeg, pivot = Offset(172f, 108f))
            }) {

            // Exhaust & Engine Block
            val exhaust = Path().apply {
                moveTo(118f, 112f)
                lineTo(182f, 104f)
                lineTo(184f, 112f)
                lineTo(120f, 120f)
                close()
            }
            drawPath(path = exhaust, color = c.metalDark)
            drawRoundRect(
                color = c.ink,
                topLeft = Offset(96f, 88f),
                size = Size(46f, 24f),
                cornerRadius = CornerRadius(8f, 8f),
            )
            drawRoundRect(
                color = c.metalDark,
                topLeft = Offset(104f, 94f),
                size = Size(26f, 12f),
                cornerRadius = CornerRadius(4f, 4f),
            )

            // Rear Delivery Box (crisp white on Direction A yellow field)
            drawRoundRect(
                color = c.boxOnYellow,
                topLeft = Offset(148f, 42f),
                size = Size(52f, 44f),
                cornerRadius = CornerRadius(9f, 9f),
            )
            // Directional shade on right/bottom side of box
            val boxShade = Path().apply {
                moveTo(188f, 42f)
                lineTo(191f, 42f)
                cubicTo(196f, 42f, 200f, 46f, 200f, 51f)
                lineTo(200f, 77f)
                cubicTo(200f, 82f, 196f, 86f, 191f, 86f)
                lineTo(148f, 86f)
                lineTo(148f, 78f)
                lineTo(184f, 78f)
                cubicTo(187f, 78f, 188f, 76f, 188f, 73f)
                lineTo(188f, 42f)
                close()
            }
            drawPath(path = boxShade, color = c.boxShadeOnYellow)
            // Box lid seam & latch
            drawLine(
                color = c.ink,
                start = Offset(148f, 56f),
                end = Offset(200f, 56f),
                strokeWidth = 3f,
            )
            drawRoundRect(
                color = c.ink,
                topLeft = Offset(169f, 52f),
                size = Size(10f, 8f),
                cornerRadius = CornerRadius(2f, 2f),
            )
            // Tail light
            drawRoundRect(
                color = c.tailLight,
                topLeft = Offset(197f, 64f),
                size = Size(5f, 11f),
                cornerRadius = CornerRadius(2f, 2f),
            )

            // Motorcycle Chassis & Tank
            val chassis = Path().apply {
                moveTo(74f, 82f)
                cubicTo(88f, 68f, 112f, 68f, 134f, 78f)
                lineTo(158f, 80f)
                lineTo(152f, 94f)
                lineTo(106f, 96f)
                lineTo(84f, 102f)
                close()
            }
            drawPath(path = chassis, color = c.body)

            val tankHi = Path().apply {
                moveTo(84f, 74f)
                cubicTo(96f, 66f, 114f, 66f, 126f, 74f)
                lineTo(118f, 82f)
                lineTo(82f, 82f)
                close()
            }
            drawPath(path = tankHi, color = c.bodyHi)

            // Rear rack bar
            drawLine(
                color = c.ink,
                start = Offset(142f, 86f),
                end = Offset(194f, 86f),
                strokeWidth = 5f,
                cap = StrokeCap.Round,
            )

            // Front Fork & Fender
            drawLine(
                color = c.metal,
                start = Offset(80f, 56f),
                end = Offset(62f, 108f),
                strokeWidth = 7f,
                cap = StrokeCap.Round,
            )
            val fender = Path().apply {
                moveTo(40f, 94f)
                cubicTo(44f, 82f, 58f, 78f, 72f, 84f)
            }
            drawPath(
                path = fender,
                color = c.body,
                style = Stroke(width = 7f, cap = StrokeCap.Round),
            )

            // Headlight housing + lit lens
            val headlightHousing = Path().apply {
                moveTo(56f, 68f)
                lineTo(70f, 68f)
                cubicTo(74f, 68f, 77f, 71f, 77f, 75f)
                cubicTo(77f, 79f, 74f, 82f, 70f, 82f)
                lineTo(56f, 82f)
                close()
            }
            drawPath(path = headlightHousing, color = c.ink)
            drawOval(
                color = c.lamp,
                topLeft = Offset(55f - 4.5f, 75f - 7f),
                size = Size(9f, 14f),
            )

            // Rider Legs & Boot
            val legs = Path().apply {
                moveTo(126f, 74f)
                lineTo(104f, 94f)
                lineTo(112f, 114f)
            }
            drawPath(
                path = legs,
                color = c.pants,
                style = Stroke(width = 14f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
            val boot = Path().apply {
                moveTo(104f, 114f)
                lineTo(122f, 114f)
                cubicTo(125f, 114f, 127f, 116f, 127f, 119f)
                lineTo(102f, 119f)
                close()
            }
            drawPath(path = boot, color = c.ink)

            // Rider Torso
            val torso = Path().apply {
                moveTo(110f, 46f)
                cubicTo(118f, 42f, 134f, 45f, 140f, 58f)
                lineTo(144f, 80f)
                lineTo(118f, 82f)
                lineTo(106f, 60f)
                close()
            }
            drawPath(path = torso, color = c.jacket)

            val torsoHi = Path().apply {
                moveTo(110f, 46f)
                cubicTo(117f, 43f, 126f, 44f, 131f, 50f)
                lineTo(120f, 76f)
                lineTo(108f, 60f)
                close()
            }
            drawPath(path = torsoHi, color = c.jacketHi)

            // Rider Arm gripping handlebars
            val arm = Path().apply {
                moveTo(116f, 54f)
                lineTo(94f, 64f)
                lineTo(78f, 58f)
            }
            drawPath(
                path = arm,
                color = c.jacketHi,
                style = Stroke(width = 11f, cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
            drawCircle(color = c.ink, radius = 5.5f, center = Offset(77f, 57f))

            // Rider Helmet
            val helmet = Path().apply {
                moveTo(104f, 34f)
                cubicTo(104f, 20f, 116f, 12f, 128f, 14f)
                cubicTo(139f, 16f, 144f, 26f, 141f, 38f)
                cubicTo(139f, 45f, 130f, 48f, 118f, 47f)
                cubicTo(109f, 46f, 104f, 42f, 104f, 34f)
                close()
            }
            drawPath(path = helmet, color = c.helmet)

            val helmetHi = Path().apply {
                moveTo(108f, 24f)
                cubicTo(114f, 16f, 124f, 14f, 132f, 16f)
                cubicTo(125f, 18f, 116f, 24f, 113f, 33f)
                close()
            }
            drawPath(path = helmetHi, color = c.helmetHi)

            // Tinted Visor
            val visor = Path().apply {
                moveTo(104f, 28f)
                lineTo(120f, 27f)
                cubicTo(122f, 27f, 123f, 29f, 123f, 32f)
                cubicTo(123f, 36f, 120f, 38f, 116f, 38f)
                lineTo(104f, 37f)
                close()
            }
            drawPath(path = visor, color = c.ink)

            // Visor glint
            drawLine(
                color = c.lamp,
                start = Offset(108f, 31f),
                end = Offset(115f, 31f),
                strokeWidth = 2f,
                cap = StrokeCap.Round,
            )
            }
        }
    }
}
