package com.minyadelivery.core.designsystem.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaTheme

enum class MapPinVisual {
    SHOP_DIAMOND,
    CUSTOMER_CIRCLE,
    OUTSIDE_AREA,
}

/**
 * Fixed center pin drawn over the map picker:
 * - SHOP_DIAMOND: white diamond with teal outline (place of purchase per VISUAL_RULES).
 * - CUSTOMER_CIRCLE: ink circle with yellow ring and stem (delivery address).
 * - OUTSIDE_AREA: red pin when outside the service zone.
 */
@Composable
fun FixedMapPin(
    visual: MapPinVisual,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    Canvas(modifier = modifier.size(44.dp)) {
        val cx = size.width / 2f
        val cy = size.height / 2f
        // Ground shadow dot at exact center (pin tip)
        drawCircle(
            color = colors.primaryLip,
            radius = 4.dp.toPx(),
            center = Offset(cx, cy),
        )

        when (visual) {
            MapPinVisual.SHOP_DIAMOND -> {
                val r = 11.dp.toPx()
                val tipY = cy - 12.dp.toPx()
                drawLine(
                    color = colors.tealDark,
                    start = Offset(cx, tipY + r * 0.7f),
                    end = Offset(cx, cy),
                    strokeWidth = 3.dp.toPx(),
                    cap = StrokeCap.Round,
                )
                val diamond = Path().apply {
                    moveTo(cx, tipY - r)
                    lineTo(cx + r, tipY)
                    lineTo(cx, tipY + r)
                    lineTo(cx - r, tipY)
                    close()
                }
                drawPath(path = diamond, color = colors.surface)
                drawPath(path = diamond, color = colors.teal, style = Stroke(width = 3.5.dp.toPx()))
                drawCircle(color = colors.teal, radius = 3.dp.toPx(), center = Offset(cx, tipY))
            }

            MapPinVisual.CUSTOMER_CIRCLE,
            MapPinVisual.OUTSIDE_AREA,
            -> {
                val headCenter = Offset(cx, cy - 14.dp.toPx())
                val outerR = 12.dp.toPx()
                val stemColor = if (visual == MapPinVisual.OUTSIDE_AREA) colors.red else colors.ink
                val ringColor = if (visual == MapPinVisual.OUTSIDE_AREA) colors.surface else colors.yellow
                val fillColor = if (visual == MapPinVisual.OUTSIDE_AREA) colors.red else colors.ink

                drawLine(
                    color = stemColor,
                    start = Offset(cx, headCenter.y + outerR - 2.dp.toPx()),
                    end = Offset(cx, cy),
                    strokeWidth = 3.dp.toPx(),
                    cap = StrokeCap.Round,
                )
                drawCircle(color = fillColor, radius = outerR, center = headCenter)
                drawCircle(
                    color = ringColor,
                    radius = outerR - 1.5.dp.toPx(),
                    center = headCenter,
                    style = Stroke(width = 3.dp.toPx()),
                )
                drawCircle(color = colors.surface, radius = 3.5.dp.toPx(), center = headCenter)
            }
        }
    }
}
