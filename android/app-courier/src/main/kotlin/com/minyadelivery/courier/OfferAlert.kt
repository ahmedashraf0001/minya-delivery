package com.minyadelivery.courier

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.minyadelivery.core.domain.CourierOffer

/**
 * A new offer while the app is not in front: a heads-up with sound, so the courier sees it within the offer's seconds.
 * It is withdrawn when the offer ends or the app comes back to the front.
 */
internal object OfferAlert {
    private const val CHANNEL = "offers"
    private const val ID = 2

    fun show(context: Context, offer: CourierOffer, nowMs: Long = System.currentTimeMillis()) {
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.courier_offer_channel), NotificationManager.IMPORTANCE_HIGH).apply {
                    enableVibration(true)
                },
            )
        }
        val open = PendingIntent.getActivity(
            context,
            1,
            Intent(context, CourierMainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val left = (offer.expiresAtMs - nowMs).coerceAtLeast(1_000L)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(com.minyadelivery.core.designsystem.R.drawable.ic_minya_launcher)
            .setContentTitle(context.getString(R.string.courier_offer_alert_title, offer.zoneName))
            .setContentText(offer.requestText)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setTimeoutAfter(left)
            .setContentIntent(open)
            .build()
        try {
            nm.notify(ID, notification)
        } catch (_: SecurityException) {
            // Notifications refused: the offer still shows when the app is opened.
        }
    }

    fun clear(context: Context) = NotificationManagerCompat.from(context).cancel(ID)
}
