package com.minyadelivery.core.map

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.minyadelivery.core.designsystem.theme.MinyaColors
import com.minyadelivery.core.designsystem.theme.MinyaMapColors
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CameraPose
import com.minyadelivery.core.domain.tracking.CourierPose
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.FollowCamera
import com.minyadelivery.core.domain.tracking.MapFrame
import kotlin.math.PI
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.tan

/** Everything one frame needs. */
internal class LivePicture(
    val camera: CameraPose,
    val courier: CourierPose?,
    val courierName: String,
    val trail: List<GeoPoint>,
    val trip: CourierTrip?,
    /** How much of the trip ahead has drawn itself, 0 to 1. */
    val reveal: Double,
    val places: List<MapPointMarker>,
    val shops: List<MapShopDot>,
    val popups: List<MapPopup>,
    val seconds: Double,
    /** Pulses and swaying run only while the courier moves. */
    val alive: Boolean,
)

@Composable
internal fun rememberPainter(measurer: TextMeasurer): LiveTripPainter {
    val colors = MinyaTheme.colors
    val mapColors = MinyaTheme.mapColors
    val tagStyle = MinyaTheme.typography.secondary
    return remember(measurer, colors, mapColors, tagStyle) { LiveTripPainter(measurer, colors, mapColors, tagStyle) }
}

/** Where places of the world are on the screen: flat, north up. */
internal class ScreenProjection(camera: CameraPose, private val size: Size, density: Float) {
    private val world = 512.0 * 2.0.pow(camera.zoom) * density
    private val centerX = worldX(camera.center.lng)
    private val centerY = worldY(camera.center.lat)

    private fun worldX(lng: Double) = (lng + 180) / 360 * world

    private fun worldY(lat: Double): Double = (1 - ln(tan(PI / 4 + Math.toRadians(lat) / 2)) / PI) / 2 * world

    fun at(p: GeoPoint): Offset = Offset(
        (worldX(p.lng) - centerX + size.width / 2).toFloat(),
        (worldY(p.lat) - centerY + size.height / 2).toFloat(),
    )
}

/** Rider size at the zoom of following. */
private const val RIDER_DP = 66.0
private const val RIDER_GROWTH_PER_ZOOM = 1.5

private enum class TagLook { PLACE, COURIER, LOST_COURIER, PICK }

/** Draws the moving things over the map. Values follow design/live-map and the dashboard's overlay. */
internal class LiveTripPainter(
    private val measurer: TextMeasurer,
    private val colors: MinyaColors,
    private val mapColors: MinyaMapColors,
    private val tagStyle: TextStyle,
) {
    var trees: List<Tree> = emptyList()
    var sprites: RiderSprites? = null
    private val path = Path()
    private val tagLayouts = HashMap<String, TextLayoutResult>()
    private val circle = Path()

    /** Where each popup was drawn last frame, top first, for taps. */
    @Volatile
    private var popupHits: List<Pair<String, Rect>> = emptyList()

    /** Where each shop was drawn last frame, for taps. */
    @Volatile
    private var shopHits: List<Pair<String, Offset>> = emptyList()

    /** The shop whose pin is within a finger's width of [at]. */
    fun shopAt(at: Offset): String? =
        shopHits.minByOrNull { (_, spot) -> (spot - at).getDistance() }?.takeIf { (_, spot) -> (spot - at).getDistance() <= shopTapRadius }?.first

    @Volatile
    private var shopTapRadius = 0f

    fun popupAt(at: Offset): String? = popupHits.firstOrNull { (_, box) -> box.inflate(6f).contains(at) }?.first

    fun draw(scope: DrawScope, picture: LivePicture, frame: MapFrame) = with(scope) {
        val project = ScreenProjection(picture.camera, size, density)
        val near = smoothStep(15.5, 16.5, picture.camera.zoom)
        val lineWidth = mix(5.5f, 11f, near).dp.toPx()
        val courier = picture.courier
        val trip = picture.trip

        drawTrees(picture, project)
        drawTrail(picture.trail.map(project::at), lineWidth)
        if (trip != null && courier != null) {
            val from = trip.line.locate(courier.point).alongM
            val to = from + (trip.line.lengthM - from) * picture.reveal
            drawTrip(trip.line.slice(from, to).map(project::at), lineWidth, picture)
            if (picture.reveal > 0.95) trip.endDoor?.let { (a, b) -> drawDoor(project.at(a), project.at(b)) }
        }

        val riderSize = riderSizeDp(picture.camera.zoom).dp.toPx()
        val taken = mutableListOf<Rect>()
        val courierAt = courier?.let { project.at(it.point) }
        val nameTag = courierAt?.let {
            val text = measured(picture.courierName)
            boxAround(Offset(it.x, it.y - riderSize * 0.66f - tagHeight(text) / 2), text)
        }
        if (courierAt != null && nameTag != null) {
            // The rider and its ring.
            val half = riderSize * 0.42f
            taken += Rect(courierAt.x - half, courierAt.y - riderSize * 0.6f, courierAt.x + half, courierAt.y + half)
            taken += nameTag
        }
        val picks = picture.shops.filter { it.rank != null }.sortedBy { it.rank }
        shopTapRadius = 24.dp.toPx()
        shopHits = picture.shops.map { it.id to project.at(it.point) }
        for (shop in picture.shops) if (shop.rank == null) {
            if (shop.label == null) drawShopDot(project.at(shop.point)) else drawShopPin(project.at(shop.point))
        }
        for (shop in picks) drawShopPick(project.at(shop.point), shop.rank ?: 0)
        for (place in picture.places) drawPin(place, project.at(place.point), picture)
        for (place in picture.places) {
            val text = measured(place.label?.takeIf { it.isNotBlank() } ?: continue)
            val box = freeSpot(project.at(place.point), text, taken, frame) ?: continue
            taken += box
            drawTag(box, text, TagLook.PLACE)
        }
        // Labelled pins: the shop's kind beside it, where there is room.
        for (shop in picture.shops) {
            val text = measured(shop.label?.takeIf { shop.rank == null } ?: continue)
            val box = freeSpot(project.at(shop.point), text, taken, frame) ?: continue
            taken += box
            drawTag(box, text, TagLook.PLACE)
        }
        for (shop in picks) {
            val text = measured("${shop.rank}. ${shop.name}")
            val box = freeSpot(project.at(shop.point), text, taken, frame) ?: continue
            taken += box
            drawTag(box, text, TagLook.PICK)
        }
        if (courier != null && courierAt != null && nameTag != null) {
            drawRing(courierAt, riderSize, courier.lost, picture)
            drawRider(courierAt, riderSize, courier)
            val look = if (courier.lost) TagLook.LOST_COURIER else TagLook.COURIER
            drawTag(nameTag, measured(picture.courierName), look)
        }
        // Requests on top of everything, so the face is never hidden.
        val hits = mutableListOf<Pair<String, Rect>>()
        for (popup in picture.popups) hits += popup.id to drawPopup(popup, project.at(popup.point), picture)
        popupHits = hits.asReversed()
    }

    private fun DrawScope.drawShopDot(at: Offset) {
        drawCircle(colors.surface, 5.5.dp.toPx(), at)
        drawCircle(colors.ink2.copy(alpha = 0.7f), 3.5.dp.toPx(), at)
    }

    /** A shop with its kind written beside it: a teal disc with a white ring. */
    private fun DrawScope.drawShopPin(at: Offset) {
        drawCircle(colors.surface, 9.dp.toPx(), at)
        drawCircle(colors.teal, 6.5.dp.toPx(), at)
    }

    /** A suggested shop: a yellow diamond with its number. */
    private fun DrawScope.drawShopPick(at: Offset, rank: Int) {
        val outer = 24.dp.toPx()
        val corner = CornerRadius(4.dp.toPx())
        rotate(45f, at) {
            drawRoundRect(colors.ink, at - Offset(outer / 2, outer / 2), Size(outer, outer), corner)
            val inner = outer - 5.dp.toPx()
            drawRoundRect(colors.yellow, at - Offset(inner / 2, inner / 2), Size(inner, inner), corner)
        }
        val number = measured(rank.toString())
        drawText(number, colors.ink, at - Offset(number.size.width / 2f, number.size.height / 2f))
    }

    /** A bubble above the request's spot: the face in a circle and the caption, with a point down to the spot. */
    private fun DrawScope.drawPopup(popup: MapPopup, at: Offset, picture: LivePicture): Rect {
        val face = 40.dp.toPx()
        val pad = 6.dp.toPx()
        val caption = measured(popup.caption)
        val width = pad + face + pad + caption.size.width + 12.dp.toPx()
        val height = face + pad * 2
        val tip = 10.dp.toPx()
        // Kept inside the screen: near an edge the bubble slides sideways and its point still marks the spot.
        val edge = 8.dp.toPx()
        val left = (at.x - width / 2).coerceAtMost(size.width - edge - width).coerceAtLeast(edge)
        val box = Rect(left, at.y - tip - height, left + width, at.y - tip)
        val pointerX = at.x.coerceIn(box.left + height / 2, (box.right - height / 2).coerceAtLeast(box.left + height / 2))

        if (popup.highlight) {
            val pulse = if (picture.alive) (picture.seconds % 1.6 / 1.6).toFloat() else 0f
            drawCircle(colors.yellow.copy(alpha = 0.55f * (1 - pulse)), (10 + pulse * 26).dp.toPx(), at)
        }
        drawCircle(colors.ink, 5.dp.toPx(), at)
        val pointer = Path().apply {
            moveTo(pointerX - 8.dp.toPx(), box.bottom - 1f)
            lineTo(pointerX + 8.dp.toPx(), box.bottom - 1f)
            lineTo(at.x, at.y - 3.dp.toPx())
            close()
        }
        val ground = if (popup.highlight) colors.yellow else colors.surface
        drawRoundRect(colors.ink.copy(alpha = 0.18f), box.topLeft + Offset(0f, 3.dp.toPx()), box.size, CornerRadius(height / 2))
        drawRoundRect(ground, box.topLeft, box.size, CornerRadius(height / 2))
        drawPath(pointer, ground)
        drawRoundRect(colors.ink, box.topLeft, box.size, CornerRadius(height / 2), style = Stroke(2.dp.toPx()))

        val faceCenter = Offset(box.left + pad + face / 2, box.top + height / 2)
        val photo = popup.photo
        if (photo != null) {
            circle.reset()
            circle.addOval(Rect(faceCenter, face / 2))
            clipPath(circle) {
                // Fill the circle: scale the shorter side to the circle and centre the rest.
                val scale = face / min(photo.width, photo.height).toFloat()
                val w = photo.width * scale
                val h = photo.height * scale
                image(photo, faceCenter - Offset(w / 2, h / 2), Size(w, h))
            }
        } else {
            drawCircle(colors.teal, face / 2, faceCenter)
            val letter = measured(popup.initial.ifBlank { "؟" })
            drawText(letter, colors.onPrimary, faceCenter - Offset(letter.size.width / 2f, letter.size.height / 2f))
        }
        drawCircle(colors.ink, face / 2, faceCenter, style = Stroke(1.5.dp.toPx()))
        drawText(caption, colors.ink, Offset(faceCenter.x + face / 2 + pad, box.top + (height - caption.size.height) / 2))
        return box
    }

    private fun DrawScope.drawTrees(picture: LivePicture, project: ScreenProjection) {
        val alpha = smoothStep(15.3, 16.0, picture.camera.zoom)
        if (alpha <= 0f) return
        val unit = (2.0.pow(picture.camera.zoom - 16.9) * 13).dp.toPx()
        val visible = Rect(Offset.Zero, size).inflate(40.dp.toPx())
        for (tree in trees) {
            val at = project.at(tree.point)
            if (!visible.contains(at)) continue
            val r = unit * tree.size
            val sway = if (picture.alive) sin(picture.seconds * 1.3 + tree.shade * 9).toFloat() * r * 0.05f else 0f
            val first = tree.shade > 0.5f
            val shadowAt = Offset(at.x - r * 0.55f, at.y - r * 0.3f)
            val crown = if (first) mapColors.treeCrown else mapColors.otherTreeCrown
            val top = if (first) mapColors.treeTop else mapColors.otherTreeTop
            drawOval(mapColors.treeShadow, shadowAt, Size(r * 2.1f, r * 1.2f), alpha)
            drawCircle(crown, r, Offset(at.x + sway, at.y - r * 0.45f), alpha)
            drawCircle(top, r * 0.6f, Offset(at.x + sway - r * 0.22f, at.y - r * 0.68f), alpha)
        }
    }

    private fun trace(points: List<Offset>): Path = path.apply {
        rewind()
        points.forEachIndexed { i, p -> if (i == 0) moveTo(p.x, p.y) else lineTo(p.x, p.y) }
    }

    private fun DrawScope.drawTrail(points: List<Offset>, lineWidth: Float) {
        if (points.size < 2) return
        val fade = Brush.linearGradient(
            listOf(mapColors.trail.copy(alpha = 0f), mapColors.trail.copy(alpha = 0.6f)),
            points.first(),
            points.last(),
        )
        drawPath(trace(points), fade, style = roundStroke(lineWidth * 0.8f))
    }

    private fun DrawScope.drawTrip(points: List<Offset>, lineWidth: Float, picture: LivePicture) {
        if (points.size < 2) return
        trace(points)
        drawPath(path, colors.ink, style = roundStroke(lineWidth + 4.dp.toPx()))
        drawPath(path, colors.yellow, style = roundStroke(lineWidth))
        val pattern = floatArrayOf(2.dp.toPx(), 26.dp.toPx())
        val shift = if (picture.alive) -(picture.seconds * 34 % 28).toFloat().dp.toPx() else 0f
        drawPath(path, colors.surface, style = roundStroke(lineWidth * 0.42f, PathEffect.dashPathEffect(pattern, shift)))
    }

    private fun DrawScope.drawDoor(street: Offset, door: Offset) = drawLine(
        colors.ink,
        street,
        door,
        strokeWidth = 2.5.dp.toPx(),
        cap = StrokeCap.Round,
        pathEffect = PathEffect.dashPathEffect(floatArrayOf(0.1f, 5.dp.toPx())),
    )

    private fun DrawScope.drawPin(place: MapPointMarker, at: Offset, picture: LivePicture) {
        if (picture.alive && place.point == picture.trip?.stop) {
            val pulse = (picture.seconds % 1.8 / 1.8).toFloat()
            val fading = colors.ink.copy(alpha = 0.35f * (1 - pulse))
            drawCircle(fading, (9 + pulse * 22).dp.toPx(), at, style = Stroke(3.dp.toPx()))
        }
        when (place.kind) {
            MapPinKind.CUSTOMER -> {
                drawCircle(colors.surface, 11.dp.toPx(), at)
                drawCircle(colors.ink, 7.dp.toPx(), at)
            }
            MapPinKind.SHOP -> rotate(45f, at) {
                val outer = 20.dp.toPx()
                val inner = 12.dp.toPx()
                val corner = CornerRadius(3.dp.toPx())
                drawRoundRect(colors.ink, at - Offset(outer / 2, outer / 2), Size(outer, outer), corner)
                drawRoundRect(colors.surface, at - Offset(inner / 2, inner / 2), Size(inner, inner), corner)
            }
        }
    }

    private fun DrawScope.drawRing(at: Offset, riderSize: Float, lost: Boolean, picture: LivePicture) {
        val pulse = if (picture.alive) 0.5f + 0.5f * sin(picture.seconds * 3).toFloat() else 0f
        val half = Size(riderSize * (0.3f + 0.012f * pulse), riderSize * (0.25f + 0.01f * pulse))
        val topLeft = Offset(at.x - half.width, at.y - riderSize * 0.02f - half.height)
        val full = half * 2f
        if (lost) {
            val dashes = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx()))
            drawOval(mapColors.lost, topLeft, full, style = Stroke(3.dp.toPx(), pathEffect = dashes))
        } else {
            drawOval(mapColors.trail.copy(alpha = 0.14f), topLeft, full)
            drawOval(colors.teal, topLeft, full, style = Stroke(3.dp.toPx()))
        }
    }

    private fun DrawScope.drawRider(at: Offset, riderSize: Float, courier: CourierPose) {
        val sheet = sprites ?: return
        val picture = sheet.picture(courier.headingDeg, courier.leanDeg, courier.lost) ?: return
        val m = sheet.manifest
        val shadowAt = at + Offset(riderSize * m.shadow.offset[0], riderSize * m.shadow.offset[1])
        val shadowSize = Size(m.shadow.width, m.shadow.height) * (riderSize / m.shadow.sourceSize)
        rotate(courier.headingDeg.toFloat(), shadowAt) {
            image(sheet.shadow, shadowAt - Offset(shadowSize.width / 2, shadowSize.height / 2), shadowSize)
        }
        val size = Size(m.frameWidth.toFloat(), m.frameHeight.toFloat()) * (riderSize / m.sourceSize)
        scale(if (picture.flip) -1f else 1f, 1f, at) {
            image(picture.image, at - Offset(size.width * m.anchor[0], size.height * m.anchor[1]), size)
        }
    }

    private fun DrawScope.image(bitmap: ImageBitmap, at: Offset, size: Size) = drawImage(
        bitmap,
        dstOffset = IntOffset(at.x.roundToInt(), at.y.roundToInt()),
        dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
        filterQuality = FilterQuality.Medium,
    )

    private fun measured(text: String): TextLayoutResult =
        tagLayouts.getOrPut(text) { measurer.measure(text, tagStyle, maxLines = 1) }

    private fun Density.tagHeight(text: TextLayoutResult): Float = text.size.height + 6.dp.toPx()

    private fun Density.boxAround(middle: Offset, text: TextLayoutResult): Rect {
        val half = Offset(text.size.width / 2 + 12.dp.toPx(), tagHeight(text) / 2)
        return Rect(middle - half, middle + half)
    }

    /** A free side of the pin, so a name never covers the courier or another name. Null when off the map. */
    private fun DrawScope.freeSpot(pin: Offset, text: TextLayoutResult, taken: List<Rect>, frame: MapFrame): Rect? {
        val edge = 8.dp.toPx()
        val bounds = Rect(
            edge,
            frame.coveredTop.dp.toPx(),
            size.width - edge,
            size.height - frame.coveredBottom.dp.toPx() - edge,
        )
        if (!bounds.inflate(24.dp.toPx()).contains(pin)) return null
        val box = boxAround(Offset.Zero, text)
        val aside = box.width / 2 + 18.dp.toPx()
        val apart = box.height / 2 + 16.dp.toPx()
        return listOf(Offset(0f, -apart), Offset(0f, apart), Offset(aside, 0f), Offset(-aside, 0f))
            .map { side ->
                val spot = box.translate(pin + side)
                val right = max(0f, bounds.left - spot.left) + min(0f, bounds.right - spot.right)
                val down = max(0f, bounds.top - spot.top) + min(0f, bounds.bottom - spot.bottom)
                spot.translate(right, down)
            }
            // No free side (the courier stands on the pin): leave the name out rather than cover them.
            .firstOrNull { spot -> taken.none(spot::overlaps) }
    }

    private fun DrawScope.drawTag(box: Rect, text: TextLayoutResult, look: TagLook) {
        val ground = when (look) {
            TagLook.PLACE -> colors.ink
            TagLook.COURIER -> colors.teal
            TagLook.LOST_COURIER -> colors.ink2
            TagLook.PICK -> colors.yellow
        }
        drawRoundRect(ground, box.topLeft, box.size, CornerRadius(10.dp.toPx()))
        val ink = if (look == TagLook.PICK) colors.ink else colors.onPrimary
        if (look == TagLook.PICK) drawRoundRect(colors.ink, box.topLeft, box.size, CornerRadius(10.dp.toPx()), style = Stroke(1.5.dp.toPx()))
        drawText(text, ink, box.topLeft + Offset(12.dp.toPx(), (box.height - text.size.height) / 2))
    }

    private fun roundStroke(width: Float, effect: PathEffect? = null) =
        Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = effect)

    /** Grows with the streets, so the rider fits a side street at every zoom. The same as on the dashboard. */
    private fun riderSizeDp(zoom: Double): Float =
        (RIDER_DP * RIDER_GROWTH_PER_ZOOM.pow(zoom - FollowCamera.FOLLOW_ZOOM)).coerceIn(40.0, 110.0).toFloat()

    private fun mix(a: Float, b: Float, f: Float) = a + (b - a) * f

    private fun smoothStep(from: Double, to: Double, x: Double): Float {
        val u = ((x - from) / (to - from)).coerceIn(0.0, 1.0)
        return (u * u * (3 - 2 * u)).toFloat()
    }
}
