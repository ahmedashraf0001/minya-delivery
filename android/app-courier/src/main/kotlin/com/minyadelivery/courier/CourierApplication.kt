package com.minyadelivery.courier

import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.AppConfigApi
import android.app.Application
import android.content.Context
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.data.SessionManager
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaNetworkStack
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.courier.CourierSession
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

interface CourierAppDependencies {
    val authRepository: AuthRepository
    val apiClient: MinyaApiClient
    val courierApi: CourierApi
    val session: CourierSession
    val town: BundledTown
    val appConfigApi: AppConfigApi
    val phoneCheckApi: PhoneCheckApi
}

class CourierAppContainer(context: Context) : CourierAppDependencies {
    private val config = ApiConfig(
        apiBaseUrl = BuildConfig.API_BASE_URL,
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabasePublishableKey = BuildConfig.SUPABASE_PUBLISHABLE_KEY,
    )

    private val networkStack = MinyaNetworkStack(config = config)
    private val sessionStorage = EncryptedSessionStorage(context)
    private val sessionManager = SessionManager(
        storage = sessionStorage,
        authClient = networkStack.authClient,
        profileFetcher = networkStack.profileClient,
        expectedRole = UserRole.COURIER,
        createUserOnOtp = false,
    )

    override val authRepository: AuthRepository = sessionManager
    override val apiClient: MinyaApiClient = networkStack.createApiClient(sessionManager)
    override val courierApi: CourierApi = networkStack.createCourierClient(apiClient)

    // The shift outlives every screen: one session for the app, run by the location service.
    override val session: CourierSession = CourierSession(
        live = networkStack.createCourierLiveClient(apiClient),
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    )
    override val town: BundledTown = BundledTown(context)
    private val appClient = networkStack.createAppClient(apiClient)
    override val appConfigApi: AppConfigApi = appClient
    override val phoneCheckApi: PhoneCheckApi = appClient
}

class CourierApplication : Application() {
    lateinit var container: CourierAppDependencies
        internal set

    override fun onCreate() {
        super.onCreate()
        container = CourierAppContainer(this)
        // The server's pushes about orders (cancelled, price approved) name this channel.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            getSystemService(android.app.NotificationManager::class.java).createNotificationChannel(
                android.app.NotificationChannel("orders", getString(R.string.courier_orders_channel), android.app.NotificationManager.IMPORTANCE_HIGH),
            )
        }
    }
}
