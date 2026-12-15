package com.minyadelivery.customer

import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import com.minyadelivery.feature.auth.PhoneConfirmNotification
import com.minyadelivery.feature.auth.PhoneConfirmViewModel
import com.minyadelivery.feature.auth.PhoneConfirmScreen
import com.minyadelivery.feature.auth.PhoneConfirmedScreen
import com.minyadelivery.feature.auth.privacyUrl
import com.minyadelivery.core.domain.PhoneRules
import androidx.compose.runtime.SideEffect
import com.minyadelivery.feature.auth.GoogleSignInViewModel
import com.minyadelivery.feature.auth.GoogleSignInScreen
import com.minyadelivery.feature.auth.GoogleIdSource
import com.minyadelivery.feature.auth.CredentialManagerGoogleIdSource
import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.customer.push.CustomerPushTokens
import com.minyadelivery.customer.push.AppVisibility
import com.minyadelivery.customer.push.CustomerPushService
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import com.minyadelivery.core.designsystem.components.MessageScreen
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.domain.AppConfigApi
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.minyadelivery.core.designsystem.components.SplashIntro
import com.minyadelivery.core.designsystem.components.minyaScreenTransition
import com.minyadelivery.core.designsystem.theme.ThemeChoice
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.auth.RoleCheckScreen
import com.minyadelivery.feature.auth.RoleCheckViewModel
import kotlinx.coroutines.flow.Flow

class CustomerMainActivity : ComponentActivity() {
    /** An order a tapped notification asked to open; cleared once shown. */
    private val openOrder = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) openOrder.value = orderIdFrom(intent)
        val container = (application as CustomerApplication).container
        setContent {
            CustomerAppRoot(
                authRepository = container.authRepository,
                orderApi = container.orderApi,
                orderLive = container.orderLive,
                town = container.town,
                draftStore = container.draftStore,
                prefs = container.prefs,
                appConfigApi = container.appConfigApi,
                phoneCheckApi = container.phoneCheckApi,
                googleIdSource = CredentialManagerGoogleIdSource(BuildConfig.GOOGLE_WEB_CLIENT_ID),
                openOrderId = openOrder.value,
                onOpenOrderHandled = { openOrder.value = null },
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        orderIdFrom(intent)?.let { openOrder.value = it }
    }

    /** A notification shown by the phone carries the push's data ("o" is the order); ours carries EXTRA_ORDER_ID. */
    private fun orderIdFrom(intent: Intent?): String? =
        intent?.getStringExtra(CustomerPushService.EXTRA_ORDER_ID) ?: intent?.getStringExtra("o")

    override fun onStart() {
        super.onStart()
        AppVisibility.foreground = true
        PhoneConfirmNotification.cancel(this)
    }

    override fun onStop() {
        AppVisibility.foreground = false
        super.onStop()
    }
}

/** Holds the view models and the draft store of one signed-in user, so the next user never meets their content. */
class SessionScope : ViewModel() {
    class Owner internal constructor(val userId: String, val draftStore: OrderDraftStore) : ViewModelStoreOwner {
        override val viewModelStore = ViewModelStore()
    }

    private var owner: Owner? = null

    fun ownerFor(userId: String, draftStore: OrderDraftStore): Owner {
        owner?.takeIf { it.userId == userId }?.let { return it }
        close()
        return Owner(userId, draftStore.forSession()).also { owner = it }
    }

    fun close() {
        owner?.viewModelStore?.clear()
        owner = null
    }

    override fun onCleared() = close()
}

@Composable
fun CustomerAppRoot(
    authRepository: AuthRepository,
    orderApi: OrderApi,
    orderLive: OrderLive,
    town: BundledTown,
    draftStore: OrderDraftStore,
    networkReturnFlow: Flow<Unit>? = null,
    /** Null in UI tests: no splash, no introduction, theme follows the phone. */
    prefs: AppPrefs? = null,
    appConfigApi: AppConfigApi? = null,
    phoneCheckApi: PhoneCheckApi? = null,
    googleIdSource: GoogleIdSource = GoogleIdSource { Result.failure(AuthError.NotConfigured) },
    openOrderId: String? = null,
    onOpenOrderHandled: () -> Unit = {},
) {
    LaunchedEffect(authRepository) {
        authRepository.verifySessionRole()
    }

    var themeChoice by remember { mutableStateOf(prefs?.theme ?: ThemeChoice.SYSTEM) }
    var showSplash by rememberSaveable { mutableStateOf(prefs != null) }
    var introSeen by remember { mutableStateOf(prefs?.introSeen ?: true) }
    // A version the server no longer accepts: only the update screen.
    var mustUpdate by remember { mutableStateOf(false) }
    LaunchedEffect(appConfigApi) {
        appConfigApi?.getAppConfig()?.onSuccess { mustUpdate = it.minCustomerVersion > BuildConfig.VERSION_CODE }
    }

    MinyaTheme(choice = themeChoice) {
      Box(Modifier.fillMaxSize()) {
        val sessionScope: SessionScope = viewModel()
        val sessionState by authRepository.sessionState.collectAsStateWithLifecycle()
        val badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}"

        val reducedMotion = MinyaTheme.reducedMotion
        // Introduction, sign-in and the signed-in app slide into one another like screens.
        val stage = when {
            sessionState is SessionState.SignedIn -> 2
            !introSeen -> 0
            else -> 1
        }
        // The number was asked for in this session: once it is confirmed, a short "confirmed" moment comes first.
        var phoneAsked by rememberSaveable { mutableStateOf(false) }
        // Signing out (or never signed in) drops the last user's view models once.
        LaunchedEffect(stage) {
            if (stage != 2) {
                sessionScope.close()
                phoneAsked = false
            }
        }
        // Pushes follow the signed-in person: register on sign-in, drop the token on sign-out.
        val pushContext = LocalContext.current.applicationContext
        var wasSignedIn by remember { mutableStateOf(false) }
        LaunchedEffect(stage == 2) {
            if (stage == 2 && appConfigApi != null) {
                wasSignedIn = true
                CustomerPushTokens.register(pushContext, appConfigApi)
            } else if (wasSignedIn) {
                wasSignedIn = false
                CustomerPushTokens.forget(pushContext)
            }
        }
        AnimatedContent(
            targetState = stage,
            transitionSpec = { minyaScreenTransition(forward = targetState > initialState, reducedMotion = reducedMotion) },
            label = "app_stage",
        ) { shownStage ->
        if (shownStage == 0) {
            CustomerOnboarding(onDone = {
                prefs?.introSeen = true
                introSeen = true
            })
            return@AnimatedContent
        }
        // The branch follows the stage being shown, not the live session: a screen on its way out stays itself.
        val shownState: SessionState = if (shownStage == 2) {
            sessionState as? SessionState.SignedIn ?: return@AnimatedContent
        } else {
            SessionState.SignedOut
        }
        when (val state = shownState) {
            SessionState.SignedOut -> {
                val signInViewModel: GoogleSignInViewModel = viewModel(
                    factory = object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T =
                            GoogleSignInViewModel(authRepository) as T
                    },
                )
                GoogleSignInScreen(
                    viewModel = signInViewModel,
                    expectedRole = UserRole.CUSTOMER,
                    badgeText = badgeText,
                    title = stringResource(R.string.customer_auth_google_title),
                    subtitle = stringResource(R.string.customer_auth_google_subtitle),
                    steps = listOf(
                        stringResource(R.string.customer_auth_step_1_title) to stringResource(R.string.customer_auth_step_1_body),
                        stringResource(R.string.customer_auth_step_2_title) to stringResource(R.string.customer_auth_step_2_body),
                        stringResource(R.string.customer_auth_step_3_title) to stringResource(R.string.customer_auth_step_3_body),
                    ),
                    finePrint = stringResource(R.string.customer_auth_fine_print),
                    idSource = googleIdSource,
                    privacyUrl = privacyUrl(BuildConfig.API_BASE_URL),
                )
            }

            is SessionState.SignedIn -> {
                if (state.session.role == UserRole.CUSTOMER && state.session.phone.isBlank() && phoneCheckApi != null) {
                    // Signed in with Google, number not confirmed yet: nothing else until it is.
                    val appContext = LocalContext.current.applicationContext
                    val phoneViewModel: PhoneConfirmViewModel = viewModel(
                        key = "phone_${state.session.userId}",
                        factory = object : ViewModelProvider.Factory {
                            @Suppress("UNCHECKED_CAST")
                            override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T =
                                PhoneConfirmViewModel(
                                    phoneCheckApi = phoneCheckApi,
                                    authRepository = authRepository,
                                    onConfirmedAway = { PhoneConfirmNotification.showConfirmed(appContext) },
                                ) as T
                        },
                    )
                    val signOutScope = rememberCoroutineScope()
                    SideEffect { phoneAsked = true }
                    PhoneConfirmScreen(
                        viewModel = phoneViewModel,
                        badgeText = badgeText,
                        onSignOut = { signOutScope.launch { authRepository.signOut() } },
                    )
                } else if (state.session.role == UserRole.CUSTOMER && phoneAsked) {
                    PhoneConfirmedScreen(
                        body = stringResource(R.string.phone_done_body, PhoneRules.formatForDisplay(state.session.phone)),
                        action = stringResource(R.string.phone_done_action),
                        onContinue = { phoneAsked = false },
                    )
                } else if (state.session.role == UserRole.CUSTOMER) {
                    key(state.session.userId) {
                        val owner = sessionScope.ownerFor(state.session.userId, draftStore)
                        CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
                            CustomerHomeScreen(
                                authRepository = authRepository,
                                orderApi = orderApi,
                                orderLive = orderLive,
                                town = town,
                                draftStore = owner.draftStore,
                                theme = themeChoice,
                                appConfigApi = appConfigApi,
                                prefs = prefs,
                                openOrderId = openOrderId,
                                onOpenOrderHandled = onOpenOrderHandled,
                                onThemeChange = { choice ->
                                    prefs?.theme = choice
                                    themeChoice = choice
                                },
                            )
                        }
                    }
                } else {
                    val roleCheckViewModel: RoleCheckViewModel = viewModel(
                        factory = object : ViewModelProvider.Factory {
                            @Suppress("UNCHECKED_CAST")
                            override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                                return RoleCheckViewModel(authRepository = authRepository) as T
                            }
                        },
                    )
                    RoleCheckScreen(
                        viewModel = roleCheckViewModel,
                        badgeText = badgeText,
                        networkReturnFlow = networkReturnFlow,
                    )
                }
            }
        }
        }
        if (mustUpdate) {
            val context = LocalContext.current
            MessageScreen(
                spot = Spot.UPDATE,
                title = stringResource(R.string.update_title),
                body = stringResource(R.string.update_body),
                action = stringResource(R.string.update_action),
                onAction = {
                    val pkg = context.packageName
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg"))) }
                        .onFailure {
                            runCatching {
                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")))
                            }
                        }
                },
                modifier = Modifier.testTag("update_screen"),
            )
        }
        if (showSplash) {
            SplashIntro(
                appName = stringResource(R.string.app_name),
                townName = stringResource(R.string.town_name),
                onFinished = { showSplash = false },
            )
        }
      }
    }
}
