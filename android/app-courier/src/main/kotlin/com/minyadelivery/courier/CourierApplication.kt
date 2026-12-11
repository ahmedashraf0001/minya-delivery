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

interface CourierAppDependencies {
    val authRepository: AuthRepository
    val apiClient: MinyaApiClient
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
}

class CourierApplication : Application() {
    lateinit var container: CourierAppDependencies
        internal set

    override fun onCreate() {
        super.onCreate()
        container = CourierAppContainer(this)
    }
}
