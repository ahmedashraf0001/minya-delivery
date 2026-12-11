package com.minyadelivery.core.map

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.minyadelivery.core.designsystem.components.FixedMapPin
import com.minyadelivery.core.designsystem.components.MapPinVisual
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.GeoPoint
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point

enum class MapPinKind(val iconName: String) {
    SHOP("pin-shop"),
    CUSTOMER("pin-customer"),
}

data class MapPointMarker(
    val point: GeoPoint,
    val kind: MapPinKind,
    val label: String? = null,
)

/**
 * Offline 3D town map displaying one or more fixed points (shop diamond, customer circle).
 * Tilted per VISUAL_RULES (52° overview, 55° close), attribution always visible.
 */
@Composable
fun MinyaPointsMap(
    points: List<MapPointMarker>,
    modifier: Modifier = Modifier,
    closeUp: Boolean = false,
) {
    val context = LocalContext.current
    val initialCenter = points.firstOrNull()?.point ?: BundledMapStyle.MINYA_CENTER
    val pitch = if (closeUp) BundledMapStyle.CLOSE_PITCH else BundledMapStyle.OVERVIEW_PITCH
    val zoom = if (closeUp) BundledMapStyle.CLOSE_ZOOM else BundledMapStyle.OVERVIEW_ZOOM

    var mapRef by remember { mutableStateOf<MapLibreMap?>(null) }
    var styleReady by remember { mutableStateOf(false) }

    val mapView = rememberOfflineMapView(
        context = context,
        initialCenter = initialCenter,
        initialZoom = zoom,
        initialPitch = pitch,
        interactive = false,
    ) { map, style ->
        mapRef = map
        styleReady = true
        updatePinsSource(style, points)
        moveCameraForPoints(map, points, pitch, zoom)
    }

    LaunchedEffect(points, styleReady) {
        val map = mapRef ?: return@LaunchedEffect
        val style = map.style ?: return@LaunchedEffect
        if (styleReady) {
            updatePinsSource(style, points)
            moveCameraForPoints(map, points, pitch, zoom)
        }
    }

    Box(modifier = modifier.testTag("minya_points_map")) {
        AndroidView(
            factory = { mapView },
            modifier = Modifier.fillMaxSize(),
        )
        MapAttributionBadge(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(MinyaSpacing.s8),
        )
    }
}

/**
 * Interactive offline 3D map where the town moves under a fixed center pin.
 * Emits the new center GeoPoint whenever the map camera becomes idle.
 */
@Composable
fun MinyaPointPickerMap(
    initialPoint: GeoPoint,
    pinKind: MapPinKind,
    onCenterChanged: (GeoPoint) -> Unit,
    modifier: Modifier = Modifier,
    isOutsideArea: Boolean = false,
    moveToPoint: GeoPoint? = null,
    moveRequestKey: Int = 0,
) {
    val context = LocalContext.current
    val latestOnCenterChanged by rememberUpdatedState(onCenterChanged)
    var mapRef by remember { mutableStateOf<MapLibreMap?>(null) }

    val mapView = rememberOfflineMapView(
        context = context,
        initialCenter = initialPoint,
        initialZoom = BundledMapStyle.CLOSE_ZOOM,
        initialPitch = BundledMapStyle.CLOSE_PITCH,
        interactive = true,
    ) { map, _ ->
        mapRef = map
        map.addOnCameraIdleListener {
            val target = map.cameraPosition.target ?: return@addOnCameraIdleListener
            latestOnCenterChanged(GeoPoint(lat = target.latitude, lng = target.longitude))
        }
    }

    LaunchedEffect(moveRequestKey) {
        if (moveRequestKey > 0 && moveToPoint != null) {
            val map = mapRef ?: return@LaunchedEffect
            val pos = CameraPosition.Builder()
                .target(LatLng(moveToPoint.lat, moveToPoint.lng))
                .zoom(BundledMapStyle.CLOSE_ZOOM)
                .tilt(BundledMapStyle.CLOSE_PITCH)
                .bearing(0.0)
                .build()
            map.animateCamera(CameraUpdateFactory.newCameraPosition(pos), 280)
        }
    }

    val pinVisual = when {
        isOutsideArea -> MapPinVisual.OUTSIDE_AREA
        pinKind == MapPinKind.SHOP -> MapPinVisual.SHOP_DIAMOND
        else -> MapPinVisual.CUSTOMER_CIRCLE
    }

    Box(modifier = modifier.testTag("minya_point_picker_map")) {
        AndroidView(
            factory = { mapView },
            modifier = Modifier.fillMaxSize(),
        )

        FixedMapPin(
            visual = pinVisual,
            modifier = Modifier
                .align(Alignment.Center)
                .testTag("map_fixed_center_pin"),
        )

        MapAttributionBadge(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(MinyaSpacing.s8),
        )
    }
}

@Composable
private fun MapAttributionBadge(modifier: Modifier = Modifier) {
    val colors = MinyaTheme.colors
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Box(
            modifier = modifier
                .clip(RoundedCornerShape(6.dp))
                .background(colors.bg.copy(alpha = 0.92f))
                .padding(horizontal = 6.dp, vertical = 2.dp)
                .testTag("map_attribution"),
        ) {
            Text(
                text = BundledMapStyle.ATTRIBUTION_TEXT,
                style = MinyaTheme.typography.mapAttribution,
                color = colors.ink2,
                maxLines = 2,
            )
        }
    }
}

@Composable
private fun rememberOfflineMapView(
    context: Context,
    initialCenter: GeoPoint,
    initialZoom: Double,
    initialPitch: Double,
    interactive: Boolean,
    onStyleReady: (MapLibreMap, Style) -> Unit,
): MapView {
    val lifecycleOwner = LocalLifecycleOwner.current
    val styleJson = remember(context) { BundledMapStyle.loadOfflineStyleJson(context) }

    val mapView = remember {
        MapLibre.getInstance(context.applicationContext)
        val options = MapLibreMapOptions.createFromAttributes(context)
            .textureMode(true)
            .attributionEnabled(false)
            .logoEnabled(false)
            .compassEnabled(false)
            .camera(
                CameraPosition.Builder()
                    .target(LatLng(initialCenter.lat, initialCenter.lng))
                    .zoom(initialZoom)
                    .tilt(initialPitch)
                    .bearing(0.0)
                    .build(),
            )
        MapView(context, options).apply {
            onCreate(null)
            getMapAsync { map ->
                map.setMaxPitchPreference(BundledMapStyle.MAX_PITCH)
                map.uiSettings.apply {
                    isAttributionEnabled = false
                    isLogoEnabled = false
                    isCompassEnabled = false
                    isScrollGesturesEnabled = interactive
                    isZoomGesturesEnabled = interactive
                    isDoubleTapGesturesEnabled = interactive
                    isQuickZoomGesturesEnabled = interactive
                    isTiltGesturesEnabled = interactive
                    isRotateGesturesEnabled = false
                }
                map.setStyle(Style.Builder().fromJson(styleJson)) { style ->
                    onStyleReady(map, style)
                }
            }
        }
    }

    DisposableEffect(lifecycleOwner, mapView) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> mapView.onStart()
                Lifecycle.Event.ON_RESUME -> mapView.onResume()
                Lifecycle.Event.ON_PAUSE -> mapView.onPause()
                Lifecycle.Event.ON_STOP -> mapView.onStop()
                else -> Unit
            }
        }
        val currentState = lifecycleOwner.lifecycle.currentState
        if (currentState.isAtLeast(Lifecycle.State.STARTED)) {
            mapView.onStart()
        }
        if (currentState.isAtLeast(Lifecycle.State.RESUMED)) {
            mapView.onResume()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            mapView.onPause()
            mapView.onStop()
            mapView.onDestroy()
        }
    }

    return mapView
}

private fun updatePinsSource(style: Style, points: List<MapPointMarker>) {
    val source = style.getSourceAs<GeoJsonSource>("pins") ?: return
    val features = points.map { marker ->
        Feature.fromGeometry(Point.fromLngLat(marker.point.lng, marker.point.lat)).apply {
            addStringProperty("icon", marker.kind.iconName)
            if (!marker.label.isNullOrBlank()) {
                addStringProperty("label", marker.label)
            }
        }
    }
    source.setGeoJson(FeatureCollection.fromFeatures(features))
}

private fun moveCameraForPoints(
    map: MapLibreMap,
    points: List<MapPointMarker>,
    pitch: Double,
    zoom: Double,
) {
    when (points.size) {
        0 -> {
            val pos = CameraPosition.Builder()
                .target(LatLng(BundledMapStyle.MINYA_CENTER.lat, BundledMapStyle.MINYA_CENTER.lng))
                .zoom(zoom)
                .tilt(pitch)
                .bearing(0.0)
                .build()
            map.moveCamera(CameraUpdateFactory.newCameraPosition(pos))
        }

        1 -> {
            val pt = points[0].point
            val pos = CameraPosition.Builder()
                .target(LatLng(pt.lat, pt.lng))
                .zoom(BundledMapStyle.CLOSE_ZOOM)
                .tilt(BundledMapStyle.CLOSE_PITCH)
                .bearing(0.0)
                .build()
            map.moveCamera(CameraUpdateFactory.newCameraPosition(pos))
        }

        else -> {
            val builder = LatLngBounds.Builder()
            points.forEach { builder.include(LatLng(it.point.lat, it.point.lng)) }
            val bounds = builder.build()
            val center = bounds.center
            val pos = CameraPosition.Builder()
                .target(center)
                .zoom(BundledMapStyle.OVERVIEW_ZOOM)
                .tilt(BundledMapStyle.OVERVIEW_PITCH)
                .bearing(0.0)
                .build()
            map.moveCamera(CameraUpdateFactory.newCameraPosition(pos))
        }
    }
}
