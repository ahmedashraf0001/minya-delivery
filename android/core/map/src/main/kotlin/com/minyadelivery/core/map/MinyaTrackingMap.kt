package com.minyadelivery.core.map

import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.minyadelivery.core.designsystem.theme.MinyaRadii
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.domain.tracking.CourierPose
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.StopKind
import com.minyadelivery.core.domain.tracking.geoDistM
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.Property
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonOptions
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point

/** What the customer's live map shows. Everything comes from the server; nothing is guessed. */
data class TrackingMapModel(
    /** The courier's recent positions, oldest first. */
    val fixes: List<CourierFix>,
    /** Raised whenever [fixes] got new positions, so the same list is not read twice. */
    val fixesVersion: Int,
    val fixesReceivedAtMs: Long,
    val lost: Boolean,
    val trip: CourierTrip?,
    val shop: GeoPoint?,
    val customer: GeoPoint?,
)

/**
 * The customer's own courier, live, on the flat town map (docs/VISUAL_RULES.md, "Live map").
 * The camera follows the courier by itself, looking ahead; touching the map stops that and
 * [followLabel] brings it back. Drawing stops whenever nothing moves.
 */
@Composable
fun MinyaTrackingMap(
    model: TrackingMapModel,
    followLabel: String,
    modifier: Modifier = Modifier,
    /** How far behind real time the rider is drawn; the courier's own phone can use a short one. */
    playbackDelayMs: Long = CourierMotion.DEFAULT_PLAYBACK_DELAY_MS,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val colors = MinyaTheme.colors
    val palette = remember(colors) {
        TrackingPalette(
            teal = colors.teal.toArgb(),
            ink = colors.ink.toArgb(),
            lost = colors.signalLost.toArgb(),
            dash = colors.routeDash.toArgb(),
            surface = colors.surface.toArgb(),
        )
    }
    val riderPx = with(density) { RIDER_NOMINAL_DP.dp.roundToPx() }
    val reducedMotion = remember(context) { isReducedMotion(context) }

    var renderer by remember { mutableStateOf<TrackingRenderer?>(null) }
    var detached by remember { mutableStateOf(false) }
    val wake = remember { Channel<Unit>(Channel.CONFLATED) }

    val initialCenter = model.fixes.lastOrNull()?.point ?: model.customer ?: model.shop ?: BundledMapStyle.MINYA_CENTER
    val mapView = rememberOfflineMapView(
        context = context,
        initialCenter = initialCenter,
        initialZoom = BundledMapStyle.FOLLOW_ZOOM,
        initialPitch = 0.0,
        interactive = true,
    ) { map, style ->
        val sprites = RiderSprites.load(context, riderPx)
        renderer = TrackingRenderer(map, style, sprites, palette, reducedMotion, playbackDelayMs) { detached = true }.also {
            it.install()
            wake.trySend(Unit)
        }
    }

    DisposableEffect(Unit) {
        onDispose { renderer?.release() }
    }

    LaunchedEffect(renderer, model) {
        renderer?.update(model)
        wake.trySend(Unit)
    }

    LaunchedEffect(renderer, detached) {
        renderer?.following = !detached
        wake.trySend(Unit)
    }

    LaunchedEffect(renderer) {
        val r = renderer ?: return@LaunchedEffect
        while (isActive) {
            val more = withFrameMillis { r.draw(System.currentTimeMillis()) }
            if (!more) wake.receive()
        }
    }

    Box(modifier = modifier.testTag("minya_tracking_map")) {
        AndroidView(factory = { mapView }, modifier = Modifier.fillMaxSize())

        if (detached && model.fixes.isNotEmpty()) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(MinyaSpacing.s12)
                    .shadow(6.dp, RoundedCornerShape(MinyaRadii.control), ambientColor = colors.floatShadow, spotColor = colors.floatShadow)
                    .clip(RoundedCornerShape(MinyaRadii.control))
                    .background(colors.surface)
                    .clickable(role = Role.Button) { detached = false }
                    .defaultMinSize(minHeight = MinyaSpacing.minTouchTarget)
                    .padding(horizontal = MinyaSpacing.s16, vertical = MinyaSpacing.s12)
                    .testTag("tracking_follow_button"),
                contentAlignment = Alignment.Center,
            ) {
                Text(text = followLabel, style = MinyaTheme.typography.bodyBold, color = colors.ink)
            }
        }

        MapAttributionBadge(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(MinyaSpacing.s8),
        )
    }
}

private fun isReducedMotion(context: Context): Boolean =
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

internal data class TrackingPalette(val teal: Int, val ink: Int, val lost: Int, val dash: Int, val surface: Int)

/** Holds the map's live layers and draws one frame at a time. Main thread only. */
private class TrackingRenderer(
    private val map: MapLibreMap,
    private val style: Style,
    private val sprites: RiderSprites?,
    private val palette: TrackingPalette,
    private val reducedMotion: Boolean,
    playbackDelayMs: Long,
    private val onUserMovedMap: () -> Unit,
) {
    private val motion = CourierMotion(playbackDelayMs = playbackDelayMs)
    private var model: TrackingMapModel? = null
    private var seenVersion = -1
    private var riderImageKey: String? = null
    private var tripShownSince: Long? = null
    private var tripKey: Any? = null
    private var cameraPlaced = false
    private var flightUntil = 0L
    private var released = false

    var following = true
        set(value) {
            val resumed = value && !field
            field = value
            if (resumed) cameraPlaced = false
        }

    fun install() {
        val lineMetrics = GeoJsonOptions().withLineMetrics(true)
        style.addSource(GeoJsonSource(SRC_TRAIL, FeatureCollection.fromFeatures(emptyList()), lineMetrics))
        style.addSource(GeoJsonSource(SRC_DASHES))
        style.addSource(GeoJsonSource(SRC_DEST))
        style.addSource(GeoJsonSource(SRC_COURIER))

        style.addLayerBelow(
            LineLayer(LAYER_TRAIL, SRC_TRAIL).withProperties(
                PropertyFactory.lineCap(Property.LINE_CAP_ROUND),
                PropertyFactory.lineJoin(Property.LINE_JOIN_ROUND),
                PropertyFactory.lineWidth(5f),
                PropertyFactory.lineGradient(
                    Expression.interpolate(
                        Expression.linear(),
                        Expression.lineProgress(),
                        Expression.stop(0f, Expression.color(withAlpha(palette.teal, 0))),
                        Expression.stop(1f, Expression.color(withAlpha(palette.teal, 150))),
                    ),
                ),
            ),
            "route-ahead-casing",
        )
        style.addLayerAbove(
            CircleLayer(LAYER_DASHES, SRC_DASHES).withProperties(
                PropertyFactory.circleRadius(1.6f),
                PropertyFactory.circleColor(palette.dash),
            ),
            "route-ahead-fill",
        )
        style.addLayerBelow(
            CircleLayer(LAYER_DEST, SRC_DEST).withProperties(
                PropertyFactory.circleColor(withAlpha(palette.teal, 0)),
                PropertyFactory.circleStrokeColor(palette.teal),
                PropertyFactory.circleStrokeWidth(2f),
                PropertyFactory.circleRadius(Expression.get("r")),
                PropertyFactory.circleStrokeOpacity(Expression.get("o")),
            ),
            "pins-icon",
        )
        style.addLayerAbove(
            CircleLayer(LAYER_RING, SRC_COURIER).withProperties(
                PropertyFactory.circleColor(Expression.get("fill")),
                PropertyFactory.circleStrokeColor(Expression.get("stroke")),
                PropertyFactory.circleStrokeWidth(2f),
                PropertyFactory.circleRadius(Expression.get("r")),
            ),
            "pins-icon",
        )
        val shadow = sprites?.shadowBitmap()
        if (sprites != null && shadow != null) {
            style.addImage(IMG_SHADOW, shadow)
            val m = sprites.manifest
            style.addLayerAbove(
                SymbolLayer(LAYER_SHADOW, SRC_COURIER).withProperties(
                    PropertyFactory.iconImage(IMG_SHADOW),
                    PropertyFactory.iconAllowOverlap(true),
                    PropertyFactory.iconIgnorePlacement(true),
                    PropertyFactory.iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP),
                    PropertyFactory.iconRotate(Expression.get("heading")),
                    PropertyFactory.iconOffset(
                        arrayOf(
                            (RIDER_NOMINAL_DP * m.shadowOffsetX).toFloat(),
                            (RIDER_NOMINAL_DP * m.shadowOffsetY).toFloat(),
                        ),
                    ),
                ),
                LAYER_RING,
            )
        }
        if (sprites != null) {
            val m = sprites.manifest
            val frameHeightDp = RIDER_NOMINAL_DP * m.frameHeight / m.sourceSize
            val frameWidthDp = RIDER_NOMINAL_DP * m.frameWidth / m.sourceSize
            style.addLayerAbove(
                SymbolLayer(LAYER_RIDER, SRC_COURIER).withProperties(
                    PropertyFactory.iconImage(IMG_RIDER),
                    PropertyFactory.iconAllowOverlap(true),
                    PropertyFactory.iconIgnorePlacement(true),
                    // The frame's ground point, not its centre, stands on the courier's position.
                    PropertyFactory.iconOffset(
                        arrayOf(
                            ((0.5 - m.anchorX) * frameWidthDp).toFloat(),
                            ((0.5 - m.anchorY) * frameHeightDp).toFloat(),
                        ),
                    ),
                ),
                if (style.getLayer(LAYER_SHADOW) != null) LAYER_SHADOW else LAYER_RING,
            )
        }

        map.addOnCameraMoveStartedListener { reason ->
            if (reason == MapLibreMap.OnCameraMoveStartedListener.REASON_API_GESTURE) {
                following = false
                onUserMovedMap()
            }
        }
    }

    fun update(next: TrackingMapModel) {
        if (released) return
        if (next.fixesVersion != seenVersion) {
            motion.add(next.fixes, next.fixesReceivedAtMs)
            seenVersion = next.fixesVersion
        }
        val key = next.trip?.let { it.stop to it.line.points.lastOrNull() }
        if (key != tripKey) {
            tripKey = key
            tripShownSince = null
        }
        model = next
        updatePins(next)
    }

    /** Draws one frame. True while something still moves and another frame is wanted. */
    fun draw(nowMs: Long): Boolean {
        if (released) return false
        val m = model ?: return false
        val pose = motion.poseAt(nowMs)
        val live = pose != null && !m.lost
        val animate = live && !reducedMotion
        var more = pose?.moving == true

        // Courier: rider, ring and shadow.
        if (pose != null) {
            drawCourier(pose, m.lost, nowMs, animate)
        } else {
            source(SRC_COURIER)?.setGeoJson(FeatureCollection.fromFeatures(emptyList()))
        }

        // Trail of the last 300 m behind the rider.
        val trail = if (pose != null) trailBehind(motion.pointsBehind(nowMs) + pose.point) else emptyList()
        source(SRC_TRAIL)?.setGeoJson(lineOrEmpty(trail))

        // Trip ahead: drawn once from the courier to the stop, then followed by moving dashes.
        val trip = m.trip
        val ahead: List<GeoPoint>
        if (trip != null && pose != null && trip.line.points.size >= 2) {
            val along = trip.line.locate(pose.point).first
            val since = tripShownSince ?: nowMs.also { tripShownSince = it }
            val drawIn = if (reducedMotion) 1.0 else ((nowMs - since).toDouble() / DRAW_IN_MS).coerceIn(0.0, 1.0)
            val eased = 1 - (1 - drawIn) * (1 - drawIn) * (1 - drawIn)
            val end = along + (trip.line.lengthM - along) * eased
            ahead = listOf(pose.point) + trip.line.slice(along, end).drop(1)
            if (drawIn < 1.0) more = true
            source(SRC_DASHES)?.setGeoJson(
                if (animate && drawIn >= 1.0) dashes(trip, along, nowMs) else FeatureCollection.fromFeatures(emptyList()),
            )
            if (animate && drawIn >= 1.0 && pose.moving) more = true
        } else {
            ahead = emptyList()
            source(SRC_DASHES)?.setGeoJson(FeatureCollection.fromFeatures(emptyList()))
        }
        source(SRC_ROUTE_AHEAD)?.setGeoJson(lineOrEmpty(ahead))

        // The stop pulses slowly while the courier moves.
        val stop = trip?.stop?.point
        if (stop != null) {
            val phase = if (animate && pose?.moving == true) ((nowMs % PULSE_MS).toDouble() / PULSE_MS) else 0.0
            val f = Feature.fromGeometry(Point.fromLngLat(stop.lng, stop.lat)).apply {
                addNumberProperty("r", 12 + 10 * phase)
                addNumberProperty("o", if (animate) 0.55 * (1 - phase) else 0.35)
            }
            source(SRC_DEST)?.setGeoJson(f)
        } else {
            source(SRC_DEST)?.setGeoJson(FeatureCollection.fromFeatures(emptyList()))
        }

        if (placeCamera(pose, m, nowMs)) more = true
        return more
    }

    private fun drawCourier(pose: CourierPose, lost: Boolean, nowMs: Long, animate: Boolean) {
        val s = sprites
        if (s != null) {
            val look = if (lost) RiderLook.LOST else RiderLook.BUSY
            val frame = pickRiderFrame(s.manifest, pose.headingDeg, pose.leanDeg)
            val key = s.frameKey(look, frame)
            if (key != riderImageKey) {
                s.frameBitmap(look, frame)?.let { bmp ->
                    style.addImage(IMG_RIDER, bmp)
                    riderImageKey = key
                }
            }
        }
        val breathe = if (animate) sin(2 * PI * (nowMs % BREATHE_MS) / BREATHE_MS) else 0.0
        val f = Feature.fromGeometry(Point.fromLngLat(pose.point.lng, pose.point.lat)).apply {
            addNumberProperty("heading", pose.headingDeg)
            addNumberProperty("r", 16 + 2.5 * breathe)
            addStringProperty("stroke", colorString(if (lost) palette.lost else palette.teal))
            addStringProperty("fill", colorString(withAlpha(if (lost) palette.lost else palette.teal, 40)))
        }
        source(SRC_COURIER)?.setGeoJson(f)
    }

    private fun placeCamera(pose: CourierPose?, m: TrackingMapModel, nowMs: Long): Boolean {
        if (!following) return false
        if (pose == null) {
            if (cameraPlaced) return false
            cameraPlaced = true
            val pts = listOfNotNull(m.shop, m.customer)
            when (pts.size) {
                0 -> Unit
                1 -> map.moveCamera(CameraUpdateFactory.newCameraPosition(flatAt(pts[0], BundledMapStyle.CLOSE_ZOOM)))
                else -> {
                    val b = LatLngBounds.Builder()
                    pts.forEach { b.include(LatLng(it.lat, it.lng)) }
                    map.moveCamera(CameraUpdateFactory.newLatLngBounds(b.build(), FIT_PADDING_PX))
                }
            }
            return false
        }
        val rad = Math.toRadians(pose.headingDeg)
        val target = GeoPoint(
            lat = pose.point.lat + cos(rad) * LOOK_AHEAD_M / M_PER_DEG_LAT,
            lng = pose.point.lng + sin(rad) * LOOK_AHEAD_M / (M_PER_DEG_LAT * cos(Math.toRadians(pose.point.lat))),
        )
        if (!cameraPlaced) {
            cameraPlaced = true
            val position = flatAt(target, BundledMapStyle.FOLLOW_ZOOM)
            if (reducedMotion) {
                map.moveCamera(CameraUpdateFactory.newCameraPosition(position))
            } else {
                map.animateCamera(CameraUpdateFactory.newCameraPosition(position), FLIGHT_MS)
                flightUntil = nowMs + FLIGHT_MS
            }
            return !reducedMotion
        }
        if (nowMs < flightUntil) return true
        val current = map.cameraPosition.target
        if (current == null || geoDistM(GeoPoint(current.latitude, current.longitude), target) > 0.3) {
            map.moveCamera(CameraUpdateFactory.newLatLng(LatLng(target.lat, target.lng)))
        }
        return false
    }

    private fun updatePins(m: TrackingMapModel) {
        val features = buildList {
            m.shop?.let { add(pin(it, MapPinKind.SHOP)) }
            m.customer?.let { add(pin(it, MapPinKind.CUSTOMER)) }
        }
        source(SRC_PINS)?.setGeoJson(FeatureCollection.fromFeatures(features))
        if (m.trip?.stop?.kind == StopKind.SHOP && m.shop == null) {
            source(SRC_PINS)?.setGeoJson(FeatureCollection.fromFeatures(features + pin(m.trip.stop.point, MapPinKind.SHOP)))
        }
    }

    private fun pin(p: GeoPoint, kind: MapPinKind): Feature =
        Feature.fromGeometry(Point.fromLngLat(p.lng, p.lat)).apply { addStringProperty("icon", kind.iconName) }

    private fun dashes(trip: CourierTrip, along: Double, nowMs: Long): FeatureCollection {
        val phase = (nowMs % DASH_PERIOD_MS).toDouble() / DASH_PERIOD_MS * DASH_SPACING_M
        val out = ArrayList<Feature>()
        var d = along + DASH_SPACING_M * 0.5 + phase
        while (d < trip.line.lengthM - 6 && out.size < MAX_DASHES) {
            val p = trip.line.pointAt(d)
            out.add(Feature.fromGeometry(Point.fromLngLat(p.lng, p.lat)))
            d += DASH_SPACING_M
        }
        return FeatureCollection.fromFeatures(out)
    }

    private fun trailBehind(points: List<GeoPoint>): List<GeoPoint> {
        if (points.size < 2) return emptyList()
        val out = ArrayList<GeoPoint>()
        out.add(points.last())
        var total = 0.0
        for (i in points.size - 2 downTo 0) {
            val seg = geoDistM(points[i], points[i + 1])
            if (total + seg >= TRAIL_M) {
                val f = (TRAIL_M - total) / seg
                val a = points[i + 1]
                val b = points[i]
                out.add(GeoPoint(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f))
                break
            }
            total += seg
            out.add(points[i])
        }
        out.reverse()
        return if (out.size >= 2) out else emptyList()
    }

    fun release() {
        released = true
        sprites?.release()
    }

    private fun source(id: String): GeoJsonSource? = if (released) null else style.getSourceAs(id)

    private fun lineOrEmpty(points: List<GeoPoint>): FeatureCollection =
        if (points.size < 2) {
            FeatureCollection.fromFeatures(emptyList())
        } else {
            FeatureCollection.fromFeature(
                Feature.fromGeometry(LineString.fromLngLats(points.map { Point.fromLngLat(it.lng, it.lat) })),
            )
        }

    private fun flatAt(p: GeoPoint, zoom: Double): CameraPosition = CameraPosition.Builder()
        .target(LatLng(p.lat, p.lng))
        .zoom(zoom)
        .tilt(0.0)
        .bearing(0.0)
        .build()

    private fun withAlpha(argb: Int, alpha: Int): Int = (argb and 0x00FFFFFF) or (alpha shl 24)

    private fun colorString(argb: Int): String {
        val a = ((argb ushr 24) and 0xFF) / 255.0
        return "rgba(${(argb shr 16) and 0xFF}, ${(argb shr 8) and 0xFF}, ${argb and 0xFF}, ${"%.3f".format(java.util.Locale.US, a)})"
    }

    companion object {
        const val SRC_TRAIL = "track-trail"
        const val SRC_DASHES = "track-dashes"
        const val SRC_DEST = "track-dest"
        const val SRC_COURIER = "track-courier"
        const val SRC_ROUTE_AHEAD = "route-ahead"
        const val SRC_PINS = "pins"
        const val LAYER_TRAIL = "track-trail"
        const val LAYER_DASHES = "track-dashes"
        const val LAYER_DEST = "track-dest"
        const val LAYER_RING = "track-ring"
        const val LAYER_SHADOW = "track-shadow"
        const val LAYER_RIDER = "track-rider"
        const val IMG_RIDER = "track-rider-frame"
        const val IMG_SHADOW = "track-rider-shadow"

        const val TRAIL_M = 300.0
        const val LOOK_AHEAD_M = 40.0
        const val M_PER_DEG_LAT = 111_132.0
        const val FLIGHT_MS = 1_200
        const val DRAW_IN_MS = 800.0
        const val PULSE_MS = 2_400L
        const val BREATHE_MS = 2_400L
        const val DASH_SPACING_M = 26.0
        const val DASH_PERIOD_MS = 1_600L
        const val MAX_DASHES = 80
        const val FIT_PADDING_PX = 120
    }
}

/** Nominal rider size S on a phone, in dp (map/README.md). */
private const val RIDER_NOMINAL_DP = 92.0
