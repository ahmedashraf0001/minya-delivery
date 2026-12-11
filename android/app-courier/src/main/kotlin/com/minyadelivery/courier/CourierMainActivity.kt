package com.minyadelivery.courier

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
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import kotlinx.coroutines.flow.Flow

class CourierMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as CourierApplication).container
        setContent {
            CourierAppRoot(
                authRepository = container.authRepository,
                courierWork = container.courierWork,
                streetRouterSource = container.streetRouterSource,
            )
        }
    }
}

@Composable
fun CourierAppRoot(
    authRepository: AuthRepository,
    networkReturnFlow: Flow<Unit>? = null,
    /** Null only in sign-in tests that have no server: the off-shift screen then shows without shift controls. */
    courierWork: CourierWork? = null,
    streetRouterSource: StreetRouterSource? = null,
) {
    LaunchedEffect(authRepository) {
        authRepository.verifySessionRole()
    }

    MinyaTheme {
        val sessionState by authRepository.sessionState.collectAsStateWithLifecycle()
        val badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}"

        when (val state = sessionState) {
            SessionState.SignedOut -> {
                LaunchedEffect(Unit) { courierWork?.close() }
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
                    if (courierWork == null) {
                        val homeViewModel: CourierAccountViewModel = viewModel(
                            factory = object : ViewModelProvider.Factory {
                                @Suppress("UNCHECKED_CAST")
                                override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                                    return CourierAccountViewModel(authRepository = authRepository) as T
                                }
                            },
                        )
                        val account by homeViewModel.uiState.collectAsStateWithLifecycle()
                        CourierOffShiftContent(state = account, onSignOut = homeViewModel::onSignOut)
                    } else {
                        val homeViewModel: CourierHomeViewModel = viewModel(
                            key = "courier_home_${state.session.userId}",
                            factory = object : ViewModelProvider.Factory {
                                @Suppress("UNCHECKED_CAST")
                                override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                                    return CourierHomeViewModel(
                                        authRepository = authRepository,
                                        work = courierWork,
                                        routerSource = streetRouterSource,
                                    ) as T
                                }
                            },
                        )
                        CourierHomeScreen(viewModel = homeViewModel)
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
}
