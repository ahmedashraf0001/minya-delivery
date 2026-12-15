package com.minyadelivery.customer

import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.AppConfigApi
import android.app.Application
import android.content.Context
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.data.SessionManager
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaNetworkStack

interface CustomerAppDependencies {
    val authRepository: AuthRepository
    val apiClient: MinyaApiClient
    val orderApi: OrderApi
    val orderLive: OrderLive
    val town: BundledTown
    val draftStore: OrderDraftStore
    val prefs: AppPrefs
    val appConfigApi: AppConfigApi
    val phoneCheckApi: PhoneCheckApi
}

class CustomerAppContainer(context: Context) : CustomerAppDependencies {
    private val config = ApiConfig(
        apiBaseUrl = BuildConfig.API_BASE_URL,
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabasePublishableKey = BuildConfig.SUPABASE_PUBLISHABLE_KEY,
    )

    private val networkStack = MinyaNetworkStack(config = config)
    private val sessionStorage = EncryptedSessionStorage(context)
    private val fileDraftStore = FileOrderDraftStore(context)
    override val draftStore: OrderDraftStore = fileDraftStore
    private val sessionManager = SessionManager(
        storage = sessionStorage,
        authClient = networkStack.authClient,
        profileFetcher = networkStack.profileClient,
        expectedRole = UserRole.CUSTOMER,
        createUserOnOtp = true,
        userLocalData = fileDraftStore,
    )

    override val authRepository: AuthRepository = sessionManager
    override val apiClient: MinyaApiClient = networkStack.createApiClient(sessionManager)
    override val orderApi: OrderApi = networkStack.createOrderClient(apiClient)
    override val orderLive: OrderLive = networkStack.createLiveOrderClient(apiClient)
    override val town = BundledTown(context)
    override val prefs = AppPrefs(context)
    private val appClient = networkStack.createAppClient(apiClient)
    override val appConfigApi: AppConfigApi = appClient
    override val phoneCheckApi: PhoneCheckApi = appClient
}

class CustomerApplication : Application() {
    lateinit var container: CustomerAppDependencies
        internal set

    override fun onCreate() {
        super.onCreate()
        container = CustomerAppContainer(this)
        // The server's pushes name this channel; it must exist before the first one arrives.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            getSystemService(android.app.NotificationManager::class.java).createNotificationChannel(
                android.app.NotificationChannel(
                    com.minyadelivery.customer.push.CustomerPushService.CHANNEL,
                    getString(R.string.push_channel_orders),
                    android.app.NotificationManager.IMPORTANCE_HIGH,
                ),
            )
        }
    }
}
