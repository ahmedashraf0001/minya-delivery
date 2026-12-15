package com.minyadelivery.core.designsystem.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.GoogleBrandColors
import com.minyadelivery.core.designsystem.theme.MinyaMotion
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.designsystem.theme.OnYellow
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/*
 * First-run setup (design/setup, approved 2026-12-15): every step has the same yellow field with a living scene that
 * stands on a road at its bottom, then the question, then the button. The rider rides further along the road as setup
 * goes on. With the phone's animations off every scene stands still at its finished state.
 */

/** Phase 0..1 of an endless loop; with animations off it rests at [rest] and the clock stops. */
@Composable
private fun loopPhase(durationMs: Int, rest: Float, label: String): Float {
    val still = MinyaTheme.reducedMotion
    val transition = rememberInfiniteTransition(label = label)
    val p by transition.animateFloat(
        initialValue = 0f,
        targetValue = if (still) 0f else 1f,
        animationSpec = infiniteRepeatable(tween(durationMs, easing = LinearEasing)),
        label = label,
    )
    return if (still) rest else p
}

/** Plays 0..1 once when first shown; with animations off it is 1 at once. */
@Composable
private fun playOnce(durationMs: Int, delayMs: Int = 0): Float {
    val still = MinyaTheme.reducedMotion
    val progress = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!still) progress.animateTo(1f, tween(durationMs, delayMillis = delayMs, easing = LinearEasing))
    }
    return progress.value
}

private fun seg(p: Float, from: Float, to: Float) = ((p - from) / (to - from)).coerceIn(0f, 1f)
private fun ease(x: Float) = MinyaMotion.standardEasing.transform(x)

@Composable
private fun rememberPath(d: String): Path = remember(d) { PathParser().parsePathString(d).toPath() }

/**
 * The yellow field of a setup step. [badge] and [trailing] share the top row; [title] and [subtitle] sit on the yellow
 * (sign-in), or stay below it (every other step). The [scene] fills the lower part, clipped, with the road at its foot.
 */
@Composable
fun SetupField(
    modifier: Modifier = Modifier,
    badge: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    title: String? = null,
    subtitle: String? = null,
    sceneHeight: Dp = 196.dp,
    /** Replaces [badge] at the start of the top row (home: the delivery address). */
    leading: (@Composable () -> Unit)? = null,
    titleStyle: TextStyle = MinyaTheme.typography.screenQuestion,
    scene: @Composable BoxScope.() -> Unit,
) {
    val large = LocalDensity.current.fontScale > 1.35f
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(bottomStart = MinyaRadii.yellowHeaderBottom, bottomEnd = MinyaRadii.yellowHeaderBottom))
            .background(MinyaTheme.colors.yellow)
            .statusBarsPadding(),
    ) {
        OnYellow {
            val colors = MinyaTheme.colors
            Column(
                Modifier.fillMaxWidth().padding(start = MinyaSpacing.screenMargin, end = MinyaSpacing.screenMargin, top = MinyaSpacing.s8),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            ) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = MinyaSpacing.minTouchTarget),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (leading != null) {
                        Box(Modifier.weight(1f, fill = false)) { leading() }
                    } else if (badge != null) {
                        Row(
                            Modifier
                                .weight(1f, fill = false)
                                .clip(RoundedCornerShape(14.dp))
                                .background(colors.yellowPress)
                                .padding(horizontal = MinyaSpacing.s12, vertical = MinyaSpacing.s8),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
                        ) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(colors.teal))
                            Text(badge, style = MinyaTheme.typography.secondary, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    } else {
                        Spacer(Modifier)
                    }
                    trailing?.invoke()
                }
                if (title != null) {
                    Text(
                        title,
                        style = titleStyle,
                        color = colors.ink,
                        modifier = Modifier.padding(top = MinyaSpacing.s4).riseIn(0).semantics { heading() },
                    )
                }
                if (subtitle != null) {
                    Text(
                        subtitle,
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.riseIn(1),
                    )
                }
            }
            Box(
                Modifier.fillMaxWidth().height(if (large) sceneHeight * 0.72f else sceneHeight).clipToBounds(),
                content = scene,
            )
        }
    }
}

/** "تخطي" on the yellow field's top row. */
@Composable
fun SetupSkip(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .heightIn(min = MinyaSpacing.minTouchTarget)
            .clip(RoundedCornerShape(14.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MinyaSpacing.s12),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = MinyaTheme.typography.bodyBold, color = MinyaTheme.colors.ink)
    }
}

/** The road at the foot of every scene. Its dashes run to the right while the rider rides left. */
@Composable
fun BoxScope.SceneRoad(moving: Boolean = true) {
    val p = loopPhase(ROAD_MS, 0f, "scene_road")
    val color = MinyaTheme.illustrationColors.ink.copy(alpha = 0.28f)
    Canvas(Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp).fillMaxWidth().height(6.dp)) {
        val period = 44.dp.toPx()
        val dash = 22.dp.toPx()
        var x = -period + if (moving) p * period else 0f
        while (x < size.width) {
            drawRoundRect(color, Offset(x, 0f), Size(dash, size.height), CornerRadius(size.height / 2))
            x += period
        }
    }
}

/** The rider on the road. [position] 0 is the left end, 1 the right end; it does not mirror in Arabic. */
@Composable
fun BoxScope.SceneRider(position: Float, modifier: Modifier = Modifier, width: Dp = 150.dp) {
    RidingRider(
        modifier
            .align(BiasAbsoluteAlignment(-1f + 2f * position.coerceIn(0f, 1f), 1f))
            .padding(start = MinyaSpacing.s8, end = MinyaSpacing.s8, bottom = 14.dp),
        width = width,
    )
}

/** A thing the person can order, floating in a pale tile. [shift] puts tiles out of step with each other. */
@Composable
fun SceneFloatingItem(modifier: Modifier = Modifier, shift: Float = 0f, content: @Composable (Modifier) -> Unit) {
    val p = loopPhase(FLOAT_MS, 0f, "scene_float")
    val tile = MinyaTheme.illustrationColors.paper.copy(alpha = 0.55f)
    Box(
        modifier
            .size(56.dp)
            .graphicsLayer {
                val v = (1f - cos((p + shift) * 2f * PI.toFloat())) / 2f
                translationY = -6.dp.toPx() * v
                rotationZ = -3f * v
            }
            .clip(RoundedCornerShape(16.dp))
            .background(tile),
        contentAlignment = Alignment.Center,
    ) {
        content(Modifier.size(42.dp))
    }
}

/** Three things the town orders most, floating above the road (sign-in). */
@Composable
fun BoxScope.SceneOrderTiles(courier: Boolean = false) {
    SceneFloatingItem(Modifier.align(AbsoluteAlignment.TopRight).offset(x = (-22).dp, y = 6.dp)) {
        if (courier) PartsIllustration(it) else FoodIllustration(it)
    }
    SceneFloatingItem(Modifier.align(Alignment.TopCenter), shift = 0.33f) { GroceryIllustration(it) }
    SceneFloatingItem(Modifier.align(AbsoluteAlignment.TopLeft).offset(x = 22.dp, y = 18.dp), shift = 0.66f) { PapersIllustration(it) }
}

/** A white note whose lines write themselves from the right, again and again. */
@Composable
fun SceneWritingNote(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    val p = loopPhase(NOTE_MS, 0.7f, "scene_note")
    val lines = listOf(0.9f to c.case, 0.7f to c.printLine, 0.82f to c.printLine, 0.5f to c.body)
    Canvas(modifier.size(132.dp, 90.dp)) {
        val r = CornerRadius(14.dp.toPx())
        val lip = 3.dp.toPx()
        drawRoundRect(c.shadow, Offset(0f, lip), Size(size.width, size.height - lip), r)
        drawRoundRect(c.paper, Offset.Zero, Size(size.width, size.height - lip), r)
        val pad = 14.dp.toPx()
        val lineH = 7.dp.toPx()
        val gap = 9.dp.toPx()
        val fade = 1f - seg(p, 0.85f, 1f)
        lines.forEachIndexed { i, (share, color) ->
            val start = i * 0.125f
            val w = (size.width - 2 * pad) * share * ease(seg(p, start, start + 0.2f))
            if (w > 0f) {
                drawRoundRect(
                    color.copy(alpha = fade),
                    Offset(size.width - pad - w, pad + i * (lineH + gap)),
                    Size(w, lineH),
                    CornerRadius(lineH / 2),
                )
            }
        }
    }
}

/** The receipt rises and its price pops up beside it. [price] reads like "190 ج.م"; [over] shows it in red (above budget). */
@Composable
fun SceneReceipt(price: String, modifier: Modifier = Modifier, over: Boolean = false) {
    val c = MinyaTheme.illustrationColors
    val p = loopPhase(RECEIPT_MS, 0.5f, "scene_receipt")
    val rise = ease(seg(p, 0f, 0.18f))
    val out = seg(p, 0.88f, 1f)
    val pop = when {
        p < 0.22f -> 0f
        p < 0.32f -> 1.12f * ease(seg(p, 0.22f, 0.32f))
        p < 0.38f -> 1.12f - 0.12f * seg(p, 0.32f, 0.38f)
        else -> 1f - out
    }
    Box(
        modifier.graphicsLayer {
            translationY = (1f - rise) * 40.dp.toPx()
            alpha = rise * (1f - out)
        },
    ) {
        SpotIllustration(Spot.RECEIPT, size = 120.dp)
        Text(
            price,
            style = MinyaTheme.typography.bodyBold,
            color = c.paper,
            modifier = Modifier
                .align(AbsoluteAlignment.TopLeft)
                .offset(x = (-30).dp, y = (-4).dp)
                .graphicsLayer {
                    scaleX = pop
                    scaleY = pop
                }
                .clip(RoundedCornerShape(12.dp))
                .background(if (over) c.alarm else c.ink)
                .padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

/** The customer's door; a ring breathes on the ground in front of it. */
@Composable
fun SceneHouse(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    val p = loopPhase(RING_MS, 1f, "scene_ring")
    val roof = rememberPath("M6 44 46 8l40 36z")
    val roofLit = rememberPath("M6 44 46 8v12L18 44z")
    Box(modifier.size(92.dp, 100.dp)) {
        Canvas(Modifier.fillMaxSize()) {
            val k = size.width / 92f
            withTransform({ scale(k, k, pivot = Offset.Zero) }) {
                drawPath(roof, c.body)
                drawPath(roofLit, c.bodyHi)
                drawRect(c.paper, Offset(14f, 42f), Size(64f, 58f))
                drawRect(c.paperShade, Offset(14f, 42f), Size(14f, 58f))
                drawRoundRect(c.ink, Offset(38f, 62f), Size(20f, 38f), CornerRadius(3f))
                drawCircle(c.accent, 2f, Offset(53f, 82f))
            }
        }
        Canvas(Modifier.align(Alignment.BottomCenter).offset(y = 6.dp).size(70.dp, 18.dp)) {
            val s = 0.4f + p
            scale(s) {
                drawOval(c.ink.copy(alpha = 0.6f * (1f - p)), style = Stroke(3.dp.toPx() / s))
            }
        }
    }
}

/**
 * A small shop with a teal awning (design/v6). Open: a dark door with goods on the shelf. Closed: a grey shutter;
 * with [shutting] it rolls half up and down again, slowly.
 */
@Composable
fun SceneShop(open: Boolean, modifier: Modifier = Modifier, shutting: Boolean = false) {
    val c = MinyaTheme.illustrationColors
    val p = loopPhase(SHUTTER_MS, 0f, "scene_shutter")
    val awning = rememberPath("M4 20h112l-6 18H10z")
    val awningLit = rememberPath("M4 20h28l-4 18H10z")
    Canvas(modifier.size(120.dp, 110.dp)) {
        val k = size.width / 120f
        withTransform({ scale(k, k, pivot = Offset.Zero) }) {
            drawRect(c.paper, Offset(10f, 34f), Size(100f, 72f))
            drawRect(c.paperShade, Offset(10f, 34f), Size(18f, 72f))
            drawPath(awning, c.body)
            drawPath(awningLit, c.bodyHi)
            if (open) {
                drawRect(c.case, Offset(34f, 50f), Size(52f, 56f))
                drawRoundRect(c.accent, Offset(40f, 60f), Size(16f, 12f), CornerRadius(2f))
                drawRoundRect(c.bread, Offset(62f, 60f), Size(18f, 12f), CornerRadius(2f))
            } else {
                val lift = if (!shutting) 1f else 1f - 0.75f * when {
                    p < 0.2f -> 0f
                    p < 0.5f -> ease(seg(p, 0.2f, 0.5f))
                    p < 0.7f -> 1f
                    else -> 1f - ease(seg(p, 0.7f, 1f))
                }
                val h = 62f * lift
                drawRect(c.case, Offset(30f, 44f), Size(60f, 62f))
                drawRect(c.metal, Offset(30f, 44f), Size(60f, h))
                var y = 54f
                while (y < 44f + h - 2f) {
                    drawRect(c.metalDark, Offset(30f, y), Size(60f, 3f))
                    y += 12f
                }
            }
        }
    }
}

/**
 * A clipboard whose lines get ticked one after another: the office is reading the request. With [scanning] a
 * magnifier glides over the lines as they are read.
 */
@Composable
fun SceneClipboard(modifier: Modifier = Modifier, scanning: Boolean = false) {
    val c = MinyaTheme.illustrationColors
    val p = loopPhase(CLIP_MS, 0.6f, "scene_clip")
    val scan = loopPhase(SCAN_MS, 0.3f, "scene_scan")
    Canvas(modifier.size(104.dp, 136.dp)) {
        val k = size.width / 104f
        withTransform({ scale(k, k, pivot = Offset.Zero) }) {
            drawRoundRect(c.shadow, Offset(0f, 11f), Size(104f, 128f), CornerRadius(12f))
            drawRoundRect(c.paper, Offset(0f, 8f), Size(104f, 128f), CornerRadius(12f))
            drawRoundRect(c.case, Offset(34f, 0f), Size(36f, 16f), CornerRadius(6f))
            val lines = listOf(60f to c.case, 48f to c.printLine, 56f to c.printLine, 40f to c.printLine)
            lines.forEachIndexed { i, (w, color) ->
                drawRoundRect(color, Offset(104f - 16f - w, 34f + i * 20f), Size(w, 7f), CornerRadius(3.5f))
            }
            for (i in 0 until 3) {
                val start = 0.1f + i * 0.2f
                val s = when {
                    p < start -> 0f
                    p < start + 0.08f -> 1.15f * ease(seg(p, start, start + 0.08f))
                    p < 0.9f -> 1f
                    else -> 1f - seg(p, 0.9f, 1f)
                }
                if (s > 0f) {
                    val center = Offset(22f, 38f + i * 20f)
                    scale(s, pivot = center) {
                        drawRoundRect(c.body, center - Offset(8f, 8f), Size(16f, 16f), CornerRadius(5f))
                    }
                }
            }
            if (scanning) {
                // A slow figure of eight over the right half, where the words are.
                val a = scan * 2f * PI.toFloat()
                val lens = Offset(66f + 18f * sin(a), 62f + 22f * sin(2f * a) * 0.5f + 14f * cos(a))
                drawLine(c.ink, lens + Offset(10f, 10f), lens + Offset(22f, 22f), strokeWidth = 6f, cap = StrokeCap.Round)
                drawCircle(c.paper.copy(alpha = 0.35f), 14f, lens)
                drawCircle(c.ink, 14f, lens, style = Stroke(5f))
            }
        }
    }
}

/** A phone; with [ringing] two arcs pulse from its corner. */
@Composable
fun ScenePhone(modifier: Modifier = Modifier, ringing: Boolean = true) {
    val c = MinyaTheme.illustrationColors
    val still = MinyaTheme.reducedMotion
    val p = loopPhase(RINGING_MS, 0f, "scene_phone")
    Canvas(modifier.size(132.dp, 132.dp)) {
        val k = size.height / 132f
        withTransform({ scale(k, k, pivot = Offset.Zero) }) {
            drawOval(c.shadow, Offset(16f, 124f), Size(60f, 8f))
            drawRoundRect(c.case, Offset(10f, 4f), Size(72f, 120f), CornerRadius(16f))
            drawRoundRect(c.paper, Offset(18f, 16f), Size(56f, 92f), CornerRadius(8f))
            drawRoundRect(c.ink, Offset(26f, 30f), Size(40f, 8f), CornerRadius(4f))
            drawRoundRect(c.printLine, Offset(26f, 48f), Size(28f, 6f), CornerRadius(3f))
            drawRoundRect(c.body, Offset(26f, 84f), Size(40f, 14f), CornerRadius(6f))
            if (ringing) {
                listOf(18f to 0f, 30f to 0.15f).forEach { (radius, delay) ->
                    val t = ((p - delay) + 1f) % 1f
                    val a = if (still) 0.5f else if (t < 0.3f) 0.7f * t / 0.3f else 0.7f * (1f - (t - 0.3f) / 0.7f)
                    drawArc(
                        c.ink.copy(alpha = a),
                        startAngle = -80f,
                        sweepAngle = 70f,
                        useCenter = false,
                        topLeft = Offset(84f - radius, 22f - radius),
                        size = Size(radius * 2, radius * 2),
                        style = Stroke(5f, cap = StrokeCap.Round),
                    )
                }
            }
        }
    }
}

/** The WhatsApp message on its way: a bubble with typing dots leaves the phone and flies off. */
@Composable
fun BoxScope.SceneSendingMessage() {
    val c = MinyaTheme.illustrationColors
    val still = MinyaTheme.reducedMotion
    val p = loopPhase(SEND_MS, 0.2f, "scene_send")
    val dots = loopPhase(DOTS_MS, 0f, "scene_dots")
    ScenePhone(Modifier.align(AbsoluteAlignment.BottomRight).padding(end = 24.dp, bottom = 26.dp), ringing = false)
    val bubbleShape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 4.dp)
    Row(
        Modifier
            .align(AbsoluteAlignment.BottomRight)
            .padding(end = 110.dp, bottom = 104.dp)
            .graphicsLayer {
                val inT = ease(seg(p, 0f, 0.2f))
                val fly = ease(seg(p, 0.2f, 1f))
                translationX = -150.dp.toPx() * fly
                translationY = (1f - inT) * 20.dp.toPx() - 14.dp.toPx() * fly
                val s = 0.6f + 0.4f * inT
                scaleX = s
                scaleY = s
                alpha = inT * (1f - seg(p, 0.75f, 1f))
            }
            .clip(bubbleShape)
            .background(c.paper)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        repeat(3) { i ->
            val hop = if (still) 0f else sin(((dots - i * 0.15f) * 2f * PI).toFloat()).coerceAtLeast(0f)
            Box(Modifier.offset(y = (-4).dp * hop).size(8.dp).clip(CircleShape).background(c.case))
        }
    }
}

/** A teal tile; the tick draws itself once and stays. */
@Composable
fun SceneTick(modifier: Modifier = Modifier) {
    val c = MinyaTheme.illustrationColors
    val p = playOnce(TICK_MS)
    val tick = rememberPath("M12 28l10 10 20-22")
    val part = remember { Path() }
    val measure = remember { PathMeasure() }
    val pop = when {
        p < 0.35f -> 1.12f * ease(seg(p, 0f, 0.35f))
        else -> 1.12f - 0.12f * seg(p, 0.35f, 0.55f)
    }
    Canvas(
        modifier.size(96.dp).graphicsLayer {
            scaleX = pop
            scaleY = pop
        },
    ) {
        val r = CornerRadius(30.dp.toPx())
        val lip = 4.dp.toPx()
        drawRoundRect(c.ink.copy(alpha = 0.3f), Offset(0f, lip), Size(size.width, size.height - lip), r)
        drawRoundRect(c.body, Offset.Zero, Size(size.width, size.height - lip), r)
        val k = size.width / 96f
        withTransform({
            scale(k, k, pivot = Offset.Zero)
            translate(21f, 19f)
        }) {
            measure.setPath(tick, false)
            part.reset()
            measure.getSegment(0f, measure.length * ease(seg(p, 0.3f, 0.8f)), part, true)
            drawPath(part, c.paper, style = Stroke(7f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

/** Pale streets with the pin dropping onto them once; then the pin hops gently. */
@Composable
fun BoxScope.ScenePinOnStreets() {
    val street = MinyaTheme.illustrationColors.paper.copy(alpha = 0.7f)
    val still = MinyaTheme.reducedMotion
    val drop = remember { Animatable(if (still) 0f else -90f) }
    LaunchedEffect(Unit) {
        if (!still) drop.animateTo(0f, spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMediumLow))
    }
    Canvas(Modifier.matchParentSizePadded()) {
        val w = size.width
        val h = size.height
        drawRoundRect(street, Offset(0f, h * 0.4f), Size(w, 10.dp.toPx()), CornerRadius(4.dp.toPx()))
        drawRoundRect(street, Offset(w * 0.3f, 0f), Size(10.dp.toPx(), h), CornerRadius(4.dp.toPx()))
        drawRoundRect(street, Offset(w * 0.72f, 0f), Size(8.dp.toPx(), h), CornerRadius(4.dp.toPx()))
        drawRoundRect(street, Offset(0f, h * 0.78f), Size(w * 0.6f, 7.dp.toPx()), CornerRadius(4.dp.toPx()))
    }
    SpotIllustration(
        Spot.PIN,
        Modifier.align(Alignment.BottomCenter).padding(bottom = 30.dp).graphicsLayer { translationY = drop.value.dp.toPx() },
        size = 104.dp,
    )
}

private fun Modifier.matchParentSizePadded(): Modifier = fillMaxSize().padding(start = 30.dp, end = 30.dp, top = 20.dp, bottom = 30.dp)

/** A spot picture standing on the road in the middle of the scene: the bell, the battery. */
@Composable
fun BoxScope.SceneSpot(spot: Spot, size: Dp = 112.dp) {
    SpotIllustration(spot, Modifier.align(Alignment.BottomCenter).padding(bottom = 26.dp), size = size)
}

/** Setup progress: one bar per step, filling from the start side as [position] moves (0-based, fractional). */
@Composable
fun SetupProgress(position: Float, count: Int, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        repeat(count) { i ->
            val filled = (position - i + 1f).coerceIn(0f, 1f)
            Box(Modifier.weight(1f).height(6.dp).clip(RoundedCornerShape(3.dp)).background(colors.paperPress)) {
                Box(Modifier.fillMaxHeight().fillMaxWidth(filled).background(colors.ink))
            }
        }
    }
}

/** How it works, as numbered steps: a short title and one line each. */
@Composable
fun NumberedSteps(steps: List<Pair<String, String>>, modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        steps.forEachIndexed { i, (title, line) ->
            Row(Modifier.riseIn(i + 1), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(colors.paper), contentAlignment = Alignment.Center) {
                    Text("${i + 1}", style = MinyaTheme.typography.bodyBold, color = colors.ink)
                }
                Column {
                    Text(title, style = MinyaTheme.typography.body.copy(fontWeight = FontWeight.SemiBold), color = colors.ink)
                    Text(line, style = MinyaTheme.typography.secondary, color = colors.ink2)
                }
            }
        }
    }
}

/** Waiting for something outside the app: the small rider rides beside the words. */
@Composable
fun WaitingLine(text: String, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
        RidingRider(Modifier.width(48.dp), width = 48.dp, showSpeedLines = false)
        Text(text, style = MinyaTheme.typography.secondary, color = MinyaTheme.colors.ink2, modifier = Modifier.weight(1f))
    }
}

/** Google's "G" on a white tile, for the sign-in button. */
@Composable
fun GoogleMark(modifier: Modifier = Modifier) {
    val red = rememberPath("M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.9 6.2C12.5 13.6 17.8 9.5 24 9.5z")
    val blue = rememberPath("M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z")
    val yellow = rememberPath("M10.6 28.6A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.6l-7.9-6.2A24 24 0 0 0 0 24c0 3.9.9 7.5 2.7 10.8l7.9-6.2z")
    val green = rememberPath("M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.2-13.4-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z")
    Box(modifier.size(32.dp).clip(RoundedCornerShape(10.dp)).background(GoogleBrandColors.tile), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(20.dp)) {
            val k = size.width / 48f
            withTransform({ scale(k, k, pivot = Offset.Zero) }) {
                drawPath(red, GoogleBrandColors.red)
                drawPath(blue, GoogleBrandColors.blue)
                drawPath(yellow, GoogleBrandColors.yellow)
                drawPath(green, GoogleBrandColors.green)
            }
        }
    }
}

/**
 * A setup step: the yellow [field] on top, then the question and its line, then [content]; the buttons in [footer]
 * stay at the bottom. Everything scrolls on small phones and with the largest font.
 */
@Composable
fun SetupScreen(
    field: @Composable () -> Unit,
    title: String?,
    body: String?,
    modifier: Modifier = Modifier,
    titleTag: String = "setup_title",
    content: @Composable ColumnScope.() -> Unit = {},
    footer: @Composable ColumnScope.() -> Unit,
) {
    val colors = MinyaTheme.colors
    Column(modifier.fillMaxSize().background(colors.bg).navigationBarsPadding()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            field()
            Column(
                Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s20),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8),
            ) {
                if (title != null) {
                    Text(
                        title,
                        style = MinyaTheme.typography.screenQuestion,
                        color = colors.ink,
                        modifier = Modifier.fillMaxWidth().riseIn(0).semantics { heading() }.testTag(titleTag),
                    )
                }
                if (body != null) {
                    Text(body, style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.fillMaxWidth().riseIn(1))
                }
                Column(
                    Modifier.fillMaxWidth().padding(top = MinyaSpacing.s8),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    content = content,
                )
            }
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s12).riseIn(3),
            verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
            content = footer,
        )
    }
}

/** A permission explained before the phone asks: the setup look with one action and a "later". */
@Composable
fun SetupMessageScreen(
    scene: @Composable BoxScope.() -> Unit,
    title: String,
    body: String,
    action: String,
    onAction: () -> Unit,
    modifier: Modifier = Modifier,
    secondary: String? = null,
    onSecondary: () -> Unit = {},
    actionLoading: Boolean = false,
) {
    SetupScreen(
        field = { SetupField(scene = scene) },
        title = title,
        body = body,
        modifier = modifier,
        titleTag = "message_title",
    ) {
        PrimaryButton(text = action, onClick = onAction, loading = actionLoading, modifier = Modifier.fillMaxWidth().testTag("message_action"))
        if (secondary != null) {
            TextLinkButton(secondary, onSecondary, Modifier.fillMaxWidth().testTag("message_secondary"))
        }
    }
}

/** The small print under the sign-in button, centred. */
@Composable
fun SetupFinePrint(text: String, modifier: Modifier = Modifier, link: String? = null, onLink: (() -> Unit)? = null) {
    val colors = MinyaTheme.colors
    Row(
        modifier.fillMaxWidth().padding(top = MinyaSpacing.s4),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MinyaTheme.typography.secondary, color = colors.ink2, textAlign = TextAlign.Center, modifier = Modifier.weight(1f, fill = false))
        if (link != null && onLink != null) {
            Box(
                Modifier.heightIn(min = MinyaSpacing.minTouchTarget).clickable(role = Role.Button, onClick = onLink).padding(horizontal = MinyaSpacing.s8),
                contentAlignment = Alignment.Center,
            ) {
                Text(link, style = MinyaTheme.typography.secondary.copy(fontWeight = FontWeight.SemiBold), color = colors.teal)
            }
        }
    }
}

private const val ROAD_MS = 900
private const val FLOAT_MS = 3_200
private const val NOTE_MS = 4_000
private const val RECEIPT_MS = 3_600
private const val RING_MS = 1_800
private const val RINGING_MS = 1_600
private const val SEND_MS = 2_800
private const val DOTS_MS = 1_000
private const val TICK_MS = 1_100
private const val SHUTTER_MS = 3_000
private const val CLIP_MS = 3_000
private const val SCAN_MS = 4_200
