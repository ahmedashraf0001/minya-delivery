package com.minyadelivery.core.map

import androidx.compose.runtime.key
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CameraPose
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.FollowCamera
import com.minyadelivery.core.domain.tracking.MapFrame
import com.minyadelivery.core.domain.tracking.poseShowing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap

/** What the map shows. [revision] changes whenever [motion] got news, which wakes a resting map. */
data class LiveTripScene(
    val motion: CourierMotion,
    val revision: Int,
    val courierName: String,
    val trip: CourierTrip?,
    val places: List<MapPointMarker>,
    /** Shops of the town: small dots, and the suggested ones numbered with their names. */
    val shops: List<MapShopDot> = emptyList(),
    /** Requests as bubbles with the customer's face; a tap reports [MapPopup.id]. */
    val popups: List<MapPopup> = emptyList(),
)

/** A shop on the map. [rank] is set for a suggested shop (1 is the best) and draws it large with its name. */
data class MapShopDot(
    val id: String,
    val point: GeoPoint,
    val name: String,
    val rank: Int? = null,
    /** The shop's kind in words: the shop is then drawn as a labelled pin instead of a dot. */
    val label: String? = null,
)

/** A request on the map: the customer's [photo] (or [initial]) and a short [caption] such as the fee. */
data class MapPopup(
    val id: String,
    val point: GeoPoint,
    val photo: ImageBitmap?,
    val initial: String,
    val caption: String,
    /** Rings it in yellow: the offer waiting for an answer. */
    val highlight: Boolean = false,
)

/** Lets the screen see whether the map follows the courier, and ask it to. */
@Stable
class LiveTripMapState {
    var isFollowing by mutableStateOf(true)
        internal set
    internal val wake = Channel<Unit>(Channel.CONFLATED)
    internal var overviewAsked by mutableIntStateOf(0)

    /** Where the middle of the map is once it stops moving (to pick a place by moving the map under a fixed pin). */
    var center: GeoPoint? by mutableStateOf(null)
        internal set

    fun follow() {
        isFollowing = true
        wake.trySend(Unit)
    }

    /** Frames the whole way to the next stop for a moment (a new leg), then follows the courier again. */
    fun reframe() {
        isFollowing = true
        overviewAsked++
        wake.trySend(Unit)
    }

    /** Stops following and frames the courier, the requests and the suggested shops together. */
    fun overview() {
        isFollowing = false
        overviewAsked++
        wake.trySend(Unit)
    }
}

/**
 * The courier's way to the customer: docs/VISUAL_RULES.md, "Live map". Opens on the whole trip, flies to the
 * courier and follows them. It draws only while something moves and only while the screen is visible.
 */
@Composable
fun LiveTripMap(
    scene: LiveTripScene,
    state: LiveTripMapState,
    town: BundledTown,
    clockMs: () -> Long,
    description: String,
    coveredTop: Dp,
    coveredBottom: Dp,
    modifier: Modifier = Modifier,
    onPopupTap: (String) -> Unit = {},
    /** A tap on a shop's pin or dot gives its id. */
    onShopTap: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val latestOnPopupTap by rememberUpdatedState(onPopupTap)
    val latestOnShopTap by rememberUpdatedState(onShopTap)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val reducedMotion = remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    val painter = rememberPainter(rememberTextMeasurer())
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var drawnAtMs by remember { mutableLongStateOf(NOT_YET) }
    val latestScene by rememberUpdatedState(scene)
    // Bumped when a rider picture arrives: the canvas draws again even if the frame loop is asleep or its clock did not move.
    var spritesTick by remember { mutableIntStateOf(0) }
    val wake: () -> Unit = remember(state) { { state.wake.trySend(Unit) } }
    val spriteReady: () -> Unit = remember(state) { { spritesTick++; state.wake.trySend(Unit) } }

    LaunchedEffect(town, painter) {
        painter.trees = town.trees()
        wake()
    }
    LaunchedEffect(context, painter) {
        // A failed load (memory, a busy disk) is tried again: without sprites the rider is never drawn.
        var attempt = 0
        while (painter.sprites == null) {
            painter.sprites = runCatching { RiderSprites.load(context.assets, scope, spriteReady) }
                .onFailure { if (it is CancellationException) throw it }
                .getOrNull()
            if (painter.sprites == null) delay(SPRITES_RETRY_MS * (++attempt).coerceAtMost(5))
        }
        spriteReady()
    }
    DisposableEffect(painter) {
        onDispose { painter.sprites?.close() }
    }

    BoxWithConstraints(
        modifier = modifier
            .testTag("live_trip_map")
            .semantics { contentDescription = description },
    ) {
        val frame = MapFrame(
            width = maxWidth.value.toDouble(),
            height = maxHeight.value.toDouble(),
            coveredTop = coveredTop.value.toDouble(),
            coveredBottom = coveredBottom.value.toDouble(),
        )
        val latestFrame by rememberUpdatedState(frame)
        val director = remember { TripDirector(FollowCamera(poseShowing(pointsToShow(scene, null), frame))) }

        val mapView = rememberOfflineMapView(
            context = context,
            initialCenter = director.camera.pose.center,
            initialZoom = director.camera.pose.zoom,
            interactive = true,
        ) { ready, _ ->
            ready.addOnCameraMoveStartedListener { reason ->
                if (reason == MapLibreMap.OnCameraMoveStartedListener.REASON_API_GESTURE) {
                    state.isFollowing = false
                    ready.pose()?.let(director.camera::hold)
                }
            }
            ready.addOnCameraMoveListener {
                if (director.camera.mode == FollowCamera.Mode.HELD) {
                    ready.pose()?.let(director.camera::hold)
                    wake()
                }
            }
            ready.addOnMapClickListener { latLng ->
                val at = ready.projection.toScreenLocation(latLng)
                val tap = Offset(at.x, at.y)
                val popup = painter.popupAt(tap)
                if (popup != null) {
                    latestOnPopupTap(popup)
                    return@addOnMapClickListener true
                }
                val shop = painter.shopAt(tap) ?: return@addOnMapClickListener false
                latestOnShopTap(shop)
                true
            }
            ready.addOnCameraIdleListener {
                ready.pose()?.let { state.center = it.center }
            }
            map = ready
        }

        LaunchedEffect(scene, frame) { wake() }

        LaunchedEffect(map, lifecycle) {
            val ready = map ?: return@LaunchedEffect
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                while (true) {
                    withFrameMillis {
                        val nowMs = clockMs()
                        director.overview(state.overviewAsked, latestScene, latestFrame, nowMs)
                        val before = director.camera.pose
                        director.step(nowMs, latestScene, latestFrame, state.isFollowing, reducedMotion)
                        val pose = director.camera.pose
                        val moved = pose != before || drawnAtMs == NOT_YET
                        if (moved && director.camera.mode != FollowCamera.Mode.HELD) ready.show(pose)
                        drawnAtMs = nowMs
                    }
                    if (!director.keepsMoving(clockMs(), latestScene, reducedMotion)) state.wake.receive()
                }
            }
        }

        key(mapView) { AndroidView(factory = { mapView }, modifier = Modifier.fillMaxSize()) }
        Canvas(Modifier.fillMaxSize()) {
            spritesTick // read: a rider picture that arrived redraws the canvas
            val nowMs = drawnAtMs
            if (nowMs != NOT_YET) {
                painter.draw(this, director.picture(nowMs, latestScene, reducedMotion), latestFrame)
            }
        }
        MapAttributionBadge(
            Modifier
                .align(Alignment.BottomStart)
                .padding(bottom = coveredBottom)
                .padding(MinyaSpacing.s8),
        )
    }
}

private const val NOT_YET = Long.MIN_VALUE
private const val SPRITES_RETRY_MS = 500L

private fun MapLibreMap.pose(): CameraPose? =
    cameraPosition.target?.let { CameraPose(GeoPoint(it.latitude, it.longitude), cameraPosition.zoom) }

private fun MapLibreMap.show(pose: CameraPose) = moveCamera(
    CameraUpdateFactory.newCameraPosition(
        CameraPosition.Builder()
            .target(LatLng(pose.center.lat, pose.center.lng))
            .zoom(pose.zoom)
            .tilt(0.0)
            .bearing(0.0)
            .build(),
    ),
)

private fun pointsToShow(scene: LiveTripScene, courier: GeoPoint?): List<GeoPoint> =
    (
        scene.places.map { it.point } +
            scene.popups.map { it.point } +
            scene.shops.filter { it.rank != null }.map { it.point } +
            listOfNotNull(courier) +
            scene.trip?.line?.points.orEmpty()
        )
        .ifEmpty { listOf(BundledMapStyle.MINYA_CENTER) }

/** Decides when the camera leaves the whole trip for the courier, and times the trip that draws itself. */
private class TripDirector(val camera: FollowCamera) {
    private var firstSeenMs: Long? = null
    private var shownStop: GeoPoint? = null
    private var tripSinceMs = 0L
    private var overviewSeen = 0
    private var overviewUntilMs = 0L

    /** A new overview request rests the camera on everything the scene shows. */
    fun overview(asked: Int, scene: LiveTripScene, frame: MapFrame, nowMs: Long) {
        if (asked == overviewSeen) return
        overviewSeen = asked
        overviewUntilMs = nowMs + OVERVIEW_HOLD_MS
        camera.rest(poseShowing(pointsToShow(scene, scene.motion.pose(nowMs)?.point), frame))
    }

    fun step(nowMs: Long, scene: LiveTripScene, frame: MapFrame, follow: Boolean, reducedMotion: Boolean) {
        val courier = scene.motion.pose(nowMs)
        if (scene.trip?.stop != shownStop) {
            shownStop = scene.trip?.stop
            tripSinceMs = nowMs
        }
        if (courier != null && firstSeenMs == null) firstSeenMs = nowMs
        val seenForMs = nowMs - (firstSeenMs ?: nowMs)
        when (camera.mode) {
            FollowCamera.Mode.RESTING ->
                if (follow && courier != null && nowMs >= overviewUntilMs && (reducedMotion || seenForMs >= WHOLE_TRIP_MS)) {
                    camera.follow(nowMs, reducedMotion)
                } else {
                    camera.rest(poseShowing(pointsToShow(scene, courier?.point), frame))
                }
            FollowCamera.Mode.HELD -> if (follow) camera.follow(nowMs, reducedMotion)
            else -> Unit
        }
        camera.step(nowMs, courier, frame)
    }

    fun picture(nowMs: Long, scene: LiveTripScene, reducedMotion: Boolean): LivePicture {
        val courier = scene.motion.pose(nowMs)
        return LivePicture(
            camera = camera.pose,
            courier = courier,
            courierName = scene.courierName,
            trail = scene.motion.trail(),
            trip = scene.trip,
            reveal = if (reducedMotion) 1.0 else FollowCamera.easeInOut((nowMs - tripSinceMs - 450) / REVEAL_MS),
            places = scene.places,
            shops = scene.shops,
            popups = scene.popups,
            seconds = nowMs / 1000.0,
            alive = !reducedMotion && (courier?.moving == true || scene.popups.any { it.highlight }),
        )
    }

    fun keepsMoving(nowMs: Long, scene: LiveTripScene, reducedMotion: Boolean): Boolean {
        val courier = scene.motion.pose(nowMs)
        // A waiting offer pulses until it is answered.
        return (!reducedMotion && scene.popups.any { it.highlight }) ||
            courier?.moving == true ||
            camera.mode == FollowCamera.Mode.FLYING ||
            (camera.mode == FollowCamera.Mode.RESTING && courier != null) ||
            (scene.trip != null && nowMs - tripSinceMs < REVEAL_MS + 500)
    }

    private companion object {
        const val WHOLE_TRIP_MS = 1_600L

        /** A new leg shows the whole way for this long before the camera follows the courier. */
        const val OVERVIEW_HOLD_MS = 1_600L
        const val REVEAL_MS = 1_100.0
    }
}
