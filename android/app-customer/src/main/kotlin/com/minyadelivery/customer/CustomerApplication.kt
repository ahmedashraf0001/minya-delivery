package com.minyadelivery.customer

import android.app.Application
import android.content.Context
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.data.FileOrderDraftStore
import com.minyadelivery.core.data.SessionManager
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import com.minyadelivery.core.map.AssetStreetRouterSource
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaNetworkStack

interface CustomerAppDependencies {
    val authRepository: AuthRepository
    val apiClient: MinyaApiClient
    val orderApi: OrderApi
    val draftStore: OrderDraftStore
    val courierTracker: CourierTracker?
    val streetRouterSource: StreetRouterSource?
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
    override val courierTracker: CourierTracker = networkStack.createCourierTracker(apiClient)
    override val streetRouterSource: StreetRouterSource = AssetStreetRouterSource(context)
}

class CustomerApplication : Application() {
    lateinit var container: CustomerAppDependencies
        internal set

    override fun onCreate() {
        super.onCreate()
        container = CustomerAppContainer(this)
    }
}
