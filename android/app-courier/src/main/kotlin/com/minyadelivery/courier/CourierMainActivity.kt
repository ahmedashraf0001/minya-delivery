package com.minyadelivery.courier

import com.minyadelivery.courier.push.CourierVisibility
import com.minyadelivery.courier.push.CourierPushTokens
import androidx.compose.runtime.remember
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.designsystem.components.MessageScreen
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import android.net.Uri
import android.content.Intent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.minyadelivery.core.designsystem.components.SplashIntro
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.compose.viewModel
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.AuthScreen
import com.minyadelivery.feature.auth.AuthViewModel
import com.minyadelivery.feature.auth.RoleCheckScreen
import com.minyadelivery.feature.auth.RoleCheckViewModel
import kotlinx.coroutines.flow.Flow

class CourierMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as CourierApplication).container
        setContent {
            CourierAppRoot(authRepository = container.authRepository, container = container)
        }
    }

    override fun onStart() {
        super.onStart()
        CourierVisibility.foreground = true
    }

    override fun onStop() {
        CourierVisibility.foreground = false
        super.onStop()
    }
}

@Composable
fun CourierAppRoot(
    authRepository: AuthRepository,
    networkReturnFlow: Flow<Unit>? = null,
    /** Null in UI tests of sign-in: the off-shift screen is shown without the shift button. */
    container: CourierAppDependencies? = null,
) {
    LaunchedEffect(authRepository) {
        authRepository.verifySessionRole()
    }

    var showSplash by rememberSaveable { mutableStateOf(container != null) }
    // A version the server no longer accepts: only the update screen.
    var mustUpdate by remember { mutableStateOf(false) }
    LaunchedEffect(container) {
        container?.appConfigApi?.getAppConfig()?.onSuccess { mustUpdate = it.minCourierVersion > BuildConfig.VERSION_CODE }
    }
    MinyaTheme {
      Box(Modifier.fillMaxSize()) {
        val sessionState by authRepository.sessionState.collectAsStateWithLifecycle()
        // Pushes follow the signed-in courier: register on sign-in, drop the token on sign-out.
        val signedIn = (sessionState as? SessionState.SignedIn)?.session?.role == UserRole.COURIER
        val pushContext = LocalContext.current.applicationContext
        var wasSignedIn by remember { mutableStateOf(false) }
        LaunchedEffect(signedIn) {
            if (signedIn && container != null) {
                wasSignedIn = true
                CourierPushTokens.register(pushContext, container.appConfigApi)
            } else if (wasSignedIn) {
                wasSignedIn = false
                CourierPushTokens.forget(pushContext)
            }
        }
        val badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}"

        when (val state = sessionState) {
            SessionState.SignedOut -> {
                val authViewModel: AuthViewModel = viewModel(
                    factory = object : ViewModelProvider.Factory {
                        @Suppress("UNCHECKED_CAST")
                        override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                            return AuthViewModel(
                                authRepository = authRepository,
                                savedStateHandle = extras.createSavedStateHandle(),
                            ) as T
                        }
                    },
                )
                AuthScreen(
                    viewModel = authViewModel,
                    expectedRole = UserRole.COURIER,
                    badgeText = badgeText,
                    phoneSubtitle = stringResource(R.string.courier_auth_phone_subtitle),
                )
            }

            is SessionState.SignedIn -> {
                if (state.session.role == UserRole.COURIER) {
                    val homeViewModel: CourierHomeViewModel = viewModel(
                        factory = object : ViewModelProvider.Factory {
                            @Suppress("UNCHECKED_CAST")
                            override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                                return CourierHomeViewModel(authRepository = authRepository) as T
                            }
                        },
                    )
                    if (container != null) {
                        CourierHome(container, homeViewModel)
                    } else {
                        CourierOffShiftScreen(viewModel = homeViewModel)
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
