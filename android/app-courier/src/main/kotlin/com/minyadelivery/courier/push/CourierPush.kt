package com.minyadelivery.courier.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.minyadelivery.core.domain.AppConfigApi
import com.minyadelivery.courier.CourierApplication
import com.minyadelivery.courier.OfferAlert
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/** Whether a screen of the courier app is showing; the screen then shows offers itself. */
object CourierVisibility {
    @Volatile
    var foreground: Boolean = false
}

object CourierPushTokens {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun register(context: Context, api: AppConfigApi) {
        if (FirebaseApp.getApps(context).isEmpty()) return
        scope.launch {
            runCatching { FirebaseMessaging.getInstance().token.await() }.getOrNull()?.let { api.registerDevice(it) }
        }
    }

    fun forget(context: Context) {
        if (FirebaseApp.getApps(context).isEmpty()) return
        scope.launch { runCatching { FirebaseMessaging.getInstance().deleteToken().await() } }
    }
}

/** A push about one of this courier's orders: if it is a new offer and the app is behind, ring. */
class CourierPushService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        val container = (application as CourierApplication).container
        scope.launch { container.appConfigApi.registerDevice(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (CourierVisibility.foreground) return
        val orderId = message.data["o"] ?: return
        val container = (application as CourierApplication).container
        scope.launch {
            val offer = container.courierApi.current().getOrNull()?.offer ?: return@launch
            if (offer.orderId == orderId) OfferAlert.show(applicationContext, offer)
        }
    }
}
