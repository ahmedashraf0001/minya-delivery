package com.minyadelivery.courier

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers

/**
 * Keeps the courier's position flowing while a shift is open, also with the screen off. Shows a
 * plain notification for as long as it runs and stops by itself when the shift ends.
 */
class CourierLocationService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var fixesJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val work = (application as CourierApplication).container.courierWork
        if (!DeviceLocationSource.hasPermission(this) || work.state.value.phase != CourierPhase.ON_SHIFT) {
            stopSelf()
            return START_NOT_STICKY
        }
        ensureChannel()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), type)
        if (fixesJob == null) {
            fixesJob = scope.launch {
                launch {
                    work.state.map { it.phase }.distinctUntilChanged().collect { phase ->
                        if (phase != CourierPhase.ON_SHIFT) stopSelf()
                    }
                }
                work.state.map { it.order != null }.distinctUntilChanged().collect { busy ->
                    restartFixes(work, busy)
                }
            }
        }
        return START_STICKY
    }

    private var updatesJob: Job? = null

    private fun restartFixes(work: CourierWork, busy: Boolean) {
        updatesJob?.cancel()
        val interval = if (busy) BUSY_INTERVAL_MS else FREE_INTERVAL_MS
        updatesJob = scope.launch {
            DeviceLocationSource.fixes(this@CourierLocationService, interval).collect(work::onFix)
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.courier_location_channel), NotificationManager.IMPORTANCE_LOW),
        )
    }

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, CourierMainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_courier_notification)
            .setContentTitle(getString(R.string.courier_location_notification_title))
            .setContentText(getString(R.string.courier_location_notification_body))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "courier_shift_location"
        private const val NOTIFICATION_ID = 4101
        const val BUSY_INTERVAL_MS = 2_000L
        const val FREE_INTERVAL_MS = 5_000L

        fun start(context: Context) {
            if (!DeviceLocationSource.hasPermission(context)) return
            runCatching {
                ContextCompat.startForegroundService(context, Intent(context, CourierLocationService::class.java))
            }
        }
    }
}
