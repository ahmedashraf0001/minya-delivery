package com.minyadelivery.courier

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.LocationFix
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/**
 * Runs while the shift is on: a location foreground service with a visible notification, started only from the
 * open app (so no background-location permission). Positions go to the shift's session, which sends them.
 */
class ShiftLocationService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val listener = LocationListener { location -> onLocation(location) }
    private var manager: LocationManager? = null
    private var turnedAt: Location? = null
    private var lastBearing = 0f

    private val session get() = (application as CourierApplication).container.session

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // startForegroundService requires startForeground before anything else, even when stopping at once.
        // Android 14+ refuses a location service without the permission: stop instead of crashing.
        val started = runCatching {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification(),
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0,
            )
        }.isSuccess
        if (!started || !hasFineLocation(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        isRunning = true
        session.start()
        scope.launch {
            // Busy (carrying an order) or free: ask the phone as often as the hub wants positions.
            combine(session.intervals, session.busyState) { intervals, busy -> if (busy) intervals.busyMs else intervals.freeMs }
                .distinctUntilChanged()
                .collect(::requestUpdates)
        }
        return START_STICKY
    }

    @SuppressLint("MissingPermission")
    private fun requestUpdates(everyMs: Long) {
        val lm = manager ?: (getSystemService(Context.LOCATION_SERVICE) as LocationManager).also { manager = it }
        lm.removeUpdates(listener)
        try {
            listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
                .forEach { provider -> lm.requestLocationUpdates(provider, everyMs, 0f, listener, Looper.getMainLooper()) }
        } catch (_: SecurityException) {
            // Location was taken away during the shift: stop instead of crashing.
            stopSelf()
        }
    }

    /** A phone without a direction gives the one from its last place, not north. */
    private fun bearingOf(location: Location): Float {
        val from = turnedAt
        if (location.hasBearing()) {
            lastBearing = location.bearing
        } else if (from != null && from.distanceTo(location) > TURN_AFTER_M) {
            lastBearing = from.bearingTo(location)
        } else if (from != null) {
            return lastBearing
        }
        turnedAt = location
        return lastBearing
    }

    private fun onLocation(location: Location) {
        session.onFix(
            LocationFix(
                atMs = location.time,
                point = GeoPoint(lat = location.latitude, lng = location.longitude),
                bearingDeg = bearingOf(location).toDouble(),
                speedMs = if (location.hasSpeed()) location.speed.toDouble() else 0.0,
                accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else 0.0,
            ),
        )
    }

    private fun notification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.courier_service_channel), NotificationManager.IMPORTANCE_LOW),
            )
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, CourierMainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(com.minyadelivery.core.designsystem.R.drawable.ic_minya_notify)
            .setContentTitle(getString(R.string.courier_service_title))
            .setContentText(getString(R.string.courier_service_body))
            .setOngoing(true)
            .setContentIntent(open)
            .build()
    }

    override fun onDestroy() {
        isRunning = false
        manager?.removeUpdates(listener)
        session.stop()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TURN_AFTER_M = 10f
        private const val CHANNEL = "shift"
        private const val NOTIFICATION_ID = 7

        /** In this process: true from start to destroy. */
        @Volatile var isRunning: Boolean = false
            private set

        fun hasFineLocation(context: Context) =
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

        /** Only with fine location granted: a started foreground service must come to the front. */
        fun start(context: Context) {
            if (hasFineLocation(context)) ContextCompat.startForegroundService(context, Intent(context, ShiftLocationService::class.java))
        }

        fun stop(context: Context) = context.stopService(Intent(context, ShiftLocationService::class.java))
    }
}
