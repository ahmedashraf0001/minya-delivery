package com.minyadelivery.courier

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import androidx.core.content.ContextCompat
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CourierFix
import kotlin.math.roundToInt
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

/** The phone's positions from Android's own LocationManager (no Play Services needed). */
object DeviceLocationSource {

    fun hasPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /** GPS when on, network otherwise. Positions worse than [MAX_ACCURACY_M] are dropped. */
    @SuppressLint("MissingPermission")
    fun fixes(context: Context, intervalMs: Long): Flow<CourierFix> = callbackFlow {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null || !hasPermission(context)) {
            close()
            return@callbackFlow
        }
        val listener = LocationListener { location -> toFix(location)?.let { trySend(it) } }
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        for (provider in providers) {
            runCatching {
                lm.requestLocationUpdates(provider, intervalMs, MIN_DISTANCE_M, listener, Looper.getMainLooper())
            }
        }
        awaitClose { runCatching { lm.removeUpdates(listener) } }
    }

    fun toFix(location: Location): CourierFix? {
        val accuracy = if (location.hasAccuracy()) location.accuracy.roundToInt() else MAX_ACCURACY_M
        if (accuracy > MAX_ACCURACY_M) return null
        if (location.latitude !in -90.0..90.0 || location.longitude !in -180.0..180.0) return null
        return CourierFix(
            atMs = location.time.takeIf { it > 0 } ?: System.currentTimeMillis(),
            point = GeoPoint(location.latitude, location.longitude),
            bearingDeg = if (location.hasBearing()) ((location.bearing.roundToInt() % 360) + 360) % 360 else 0,
            speedMps = if (location.hasSpeed()) location.speed.toDouble().coerceAtLeast(0.0) else 0.0,
            accuracyM = accuracy.coerceAtLeast(0),
        )
    }

    private const val MIN_DISTANCE_M = 0f
    private const val MAX_ACCURACY_M = 100
}
