package com.minyadelivery.customer.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.minyadelivery.core.domain.AppConfigApi
import com.minyadelivery.customer.CustomerApplication
import com.minyadelivery.customer.CustomerMainActivity
import com.minyadelivery.customer.R
import com.minyadelivery.feature.order.OrderCopy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/** Whether a screen of the app is showing; pushes then stay quiet because the screen updates itself. */
object AppVisibility {
    @Volatile
    var foreground: Boolean = false
}

object CustomerPushTokens {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Sends this phone's token to the server; call after sign-in. Without Firebase config it does nothing. */
    fun register(context: Context, api: AppConfigApi) {
        if (FirebaseApp.getApps(context).isEmpty()) return
        scope.launch {
            runCatching { FirebaseMessaging.getInstance().token.await() }.getOrNull()?.let { api.registerDevice(it) }
        }
    }

    /** On sign-out: the old token stops working, so this phone gets no more pushes for that person. */
    fun forget(context: Context) {
        if (FirebaseApp.getApps(context).isEmpty()) return
        scope.launch { runCatching { FirebaseMessaging.getInstance().deleteToken().await() } }
    }
}

/**
 * An order changed: the push carries only its id, so the app reads the order and says its state in the notification.
 * Nothing is shown while the app is in front.
 */
class CustomerPushService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        val container = (application as CustomerApplication).container
        scope.launch { container.appConfigApi.registerDevice(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val orderId = message.data["o"] ?: return
        if (AppVisibility.foreground) return
        val container = (application as CustomerApplication).container
        scope.launch {
            val order = container.orderApi.getOrder(orderId).getOrNull() ?: return@launch
            val words = OrderCopy.statePresentation(resources, order)
            show(applicationContext, orderId, words.title, words.subtitle)
        }
    }

    private fun show(context: Context, orderId: String, title: String, body: String) {
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.push_channel_orders), NotificationManager.IMPORTANCE_HIGH),
            )
        }
        val open = PendingIntent.getActivity(
            context,
            orderId.hashCode(),
            Intent(context, CustomerMainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_ORDER_ID, orderId),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(com.minyadelivery.core.designsystem.R.drawable.ic_minya_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(open)
            .build()
        try {
            // One notification per order: a newer state replaces the older one.
            nm.notify(orderId.hashCode(), notification)
        } catch (_: SecurityException) {
            // Notifications refused.
        }
    }

    companion object {
        const val CHANNEL = "orders"
        const val EXTRA_ORDER_ID = "order_id"
    }
}
