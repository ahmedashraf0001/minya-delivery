package com.minyadelivery.courier

import android.app.Application
import android.content.Context
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.data.SessionManager
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaNetworkStack
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import com.minyadelivery.core.map.AssetStreetRouterSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

interface CourierAppDependencies {
    val authRepository: AuthRepository
    val apiClient: MinyaApiClient
    val courierWork: CourierWork
    val streetRouterSource: StreetRouterSource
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

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** One per process: the screens and the location service share it. */
    override val courierWork: CourierWork = CourierWork(
        api = networkStack.createCourierClient(apiClient),
        link = networkStack.createCourierLink(apiClient),
        scope = appScope,
    )

    override val streetRouterSource: StreetRouterSource = AssetStreetRouterSource(context.applicationContext)
}

class CourierApplication : Application() {
    lateinit var container: CourierAppDependencies
        internal set

    override fun onCreate() {
        super.onCreate()
        container = CourierAppContainer(this)
    }
}
