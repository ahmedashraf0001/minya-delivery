package com.minyadelivery.core.designsystem.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaIllustrationColors
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import kotlin.math.PI
import kotlin.math.sin

/** The small pictures of the message and permission screens (design/v5). Drawn in a 120×120 box. */
enum class Spot { PIN, BELL, RECEIPT, BATTERY, MOON, AWAY, WIFI, UPDATE, BAG }

/**
 * A spot picture that breathes: it floats a little, the bell swings, the pin hops, the moon's stars blink.
 * Still when the phone's animations are off.
 */
@Composable
fun SpotIllustration(spot: Spot, modifier: Modifier = Modifier, size: Dp = 120.dp) {
    val c = MinyaTheme.illustrationColors
    val still = MinyaTheme.reducedMotion
    val transition = rememberInfiniteTransition(label = "spot")
    val t by transition.animateFloat(
        initialValue = 0f,
        targetValue = if (still) 0f else 1f,
        animationSpec = infiniteRepeatable(tween(IDLE_MS, easing = LinearEasing)),
        label = "idle",
    )
    val paths = remember { PathCache() }
    Canvas(modifier.size(size)) {
        val k = this.size.width / 120f
        val wave = sin(t * 2 * PI).toFloat()
        withTransform({ scale(k, k, pivot = Offset.Zero) }) {
            when (spot) {
                Spot.PIN -> pin(c, paths, hop = if (still) 0f else maxOf(0f, wave) * 6f)
                Spot.BELL -> bell(c, paths, swing = wave * 8f)
                Spot.RECEIPT -> receipt(c, paths, float = wave * 2f)
                Spot.BATTERY -> battery(c, paths, fill = if (still) 1f else (t * 1.4f).coerceAtMost(1f))
                Spot.MOON -> moon(c, paths, blink = (wave + 1f) / 2f)
                Spot.AWAY -> away(c, paths, hop = maxOf(0f, wave) * 5f)
                Spot.WIFI -> wifi(c, paths, pulse = (wave + 1f) / 2f)
                Spot.UPDATE -> update(c, paths, nudge = maxOf(0f, wave) * 5f)
                Spot.BAG -> bag(c, paths, float = wave * 2.5f)
            }
        }
    }
}

private class PathCache {
    private val map = HashMap<String, Path>()
    operator fun get(d: String): Path = map.getOrPut(d) { PathParser().parsePathString(d).toPath() }
}

private fun DrawScope.shadow(c: MinyaIllustrationColors, cx: Float, cy: Float, rx: Float, ry: Float, scale: Float = 1f) =
    drawOval(c.shadow, Offset(cx - rx * scale, cy - ry * scale), Size(rx * 2 * scale, ry * 2 * scale))

private fun DrawScope.rect(color: Color, x: Float, y: Float, w: Float, h: Float, r: Float) =
    drawRoundRect(color, Offset(x, y), Size(w, h), CornerRadius(r, r))

private fun DrawScope.pin(c: MinyaIllustrationColors, p: PathCache, hop: Float) {
    shadow(c, 60f, 104f, 30f, 7f, 1f - hop / 30f)
    translate(top = -hop) {
        drawPath(p["M60 14c-20 0-34 15-34 33 0 24 34 55 34 55s34-31 34-55c0-18-14-33-34-33z"], c.body)
        drawPath(p["M60 14c-20 0-34 15-34 33 0 6 2 12 5 18 6-20 18-36 41-48-4-2-8-3-12-3z"], c.bodyHi)
        drawCircle(c.cream, 13f, Offset(60f, 46f))
    }
}

private fun DrawScope.bell(c: MinyaIllustrationColors, p: PathCache, swing: Float) {
    shadow(c, 60f, 106f, 28f, 6f)
    rotate(swing, pivot = Offset(60f, 14f)) {
        drawCircle(c.accentShade, 10f, Offset(60f + swing * 0.6f, 92f))
        drawPath(p["M60 18c-19 0-30 14-30 32v20l-10 14h80L90 70V50c0-18-11-32-30-32z"], c.accent)
        drawPath(p["M60 18c-19 0-30 14-30 32v20l-10 14h22c-3-20 0-48 18-66z"], c.accentHi)
        rect(c.accentShade, 54f, 10f, 12f, 12f, 6f)
    }
    drawCircle(c.alarm, 12f, Offset(92f, 30f))
}

private fun DrawScope.receipt(c: MinyaIllustrationColors, p: PathCache, float: Float) {
    shadow(c, 60f, 108f, 30f, 6f)
    translate(top = float) {
        drawPath(p["M30 14h60v88l-10-7-10 7-10-7-10 7-10-7-10 7z"], c.paper)
        drawPath(p["M30 14h14v88l-4-3-10 3z"], c.paperShade)
        rect(c.case, 40f, 32f, 40f, 6f, 3f)
        rect(c.printLine, 40f, 48f, 28f, 5f, 2.5f)
        rect(c.printLine, 40f, 60f, 34f, 5f, 2.5f)
        rect(c.body, 40f, 78f, 40f, 8f, 4f)
    }
}

private fun DrawScope.battery(c: MinyaIllustrationColors, p: PathCache, fill: Float) {
    shadow(c, 60f, 108f, 26f, 6f)
    rect(c.case, 48f, 10f, 24f, 10f, 4f)
    rect(c.case, 34f, 18f, 52f, 84f, 12f)
    rect(c.cream, 40f, 24f, 40f, 72f, 8f)
    val h = 72f * fill
    rect(c.body, 40f, 96f - h, 40f, h, 8f)
    if (fill > 0.6f) drawPath(p["M64 34 50 60h10l-4 22 16-30H62z"], c.accent)
}

private fun DrawScope.moon(c: MinyaIllustrationColors, p: PathCache, blink: Float) {
    shadow(c, 60f, 108f, 30f, 6f)
    drawPath(p["M74 16a40 40 0 1 0 30 56A34 34 0 0 1 74 16z"], c.accent)
    drawPath(p["M74 16a40 40 0 0 0-46 40c0 6 1 11 3 16 2-30 20-50 43-56z"], c.accentHi)
    drawCircle(c.body.copy(alpha = 0.4f + 0.6f * blink), 4f, Offset(96f, 26f))
    drawCircle(c.body.copy(alpha = 1f - 0.6f * blink), 2.5f, Offset(104f, 44f))
}

private fun DrawScope.away(c: MinyaIllustrationColors, p: PathCache, hop: Float) {
    shadow(c, 60f, 106f, 40f, 8f)
    drawPath(p["M14 92c14-6 30-4 46 2s30 6 46 0"], c.body, style = Stroke(8f, cap = StrokeCap.Round))
    rect(c.paperShade, 18f, 50f, 34f, 30f, 6f)
    rect(c.printLine, 26f, 40f, 18f, 12f, 3f)
    translate(top = -hop) {
        drawPath(p["M78 16c-11 0-19 8-19 18 0 13 19 31 19 31s19-18 19-31c0-10-8-18-19-18z"], c.alarm)
        drawCircle(c.cream, 7f, Offset(78f, 34f))
    }
}

private fun DrawScope.wifi(c: MinyaIllustrationColors, p: PathCache, pulse: Float) {
    shadow(c, 60f, 106f, 26f, 6f)
    val faint = c.printLine
    drawPath(p["M14 46a66 66 0 0 1 92 0"], faint.copy(alpha = 0.5f + 0.5f * pulse), style = Stroke(10f, cap = StrokeCap.Round))
    drawPath(p["M30 62a42 42 0 0 1 60 0"], faint, style = Stroke(10f, cap = StrokeCap.Round))
    drawPath(p["M46 78a20 20 0 0 1 28 0"], c.case, style = Stroke(10f, cap = StrokeCap.Round))
    drawCircle(c.case, 7f, Offset(60f, 94f))
    drawLine(c.alarm, Offset(24f, 20f), Offset(96f, 98f), strokeWidth = 9f, cap = StrokeCap.Round)
}

private fun DrawScope.update(c: MinyaIllustrationColors, p: PathCache, nudge: Float) {
    shadow(c, 60f, 108f, 24f, 6f)
    rect(c.case, 34f, 8f, 52f, 96f, 12f)
    rect(c.accent, 40f, 18f, 40f, 76f, 6f)
    translate(top = nudge) {
        drawPath(p["M60 36v34M46 56l14 14 14-14"], c.ink, style = Stroke(8f, cap = StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
    }
}

private fun DrawScope.bag(c: MinyaIllustrationColors, p: PathCache, float: Float) {
    shadow(c, 60f, 108f, 34f, 6f)
    translate(top = float) {
        drawPath(p["M42 34c0-12 8-20 18-20s18 8 18 20"], c.body, style = Stroke(7f, cap = StrokeCap.Round))
        drawPath(p["M24 34h72l-6 70H30z"], c.body)
        drawPath(p["M24 34h22l-4 70H30z"], c.bodyHi)
        rect(c.accent, 44f, 56f, 32f, 8f, 4f)
        rect(c.cutout, 50f, 70f, 20f, 6f, 3f)
    }
}

private const val IDLE_MS = 2_400
