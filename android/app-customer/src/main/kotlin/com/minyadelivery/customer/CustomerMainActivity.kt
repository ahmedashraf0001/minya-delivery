package com.minyadelivery.customer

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

class CustomerMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val authRepository = (application as CustomerApplication).container.authRepository
        setContent {
            CustomerAppRoot(authRepository = authRepository)
        }
    }
}

@Composable
fun CustomerAppRoot(
    authRepository: AuthRepository,
    networkReturnFlow: Flow<Unit>? = null,
) {
    LaunchedEffect(authRepository) {
        authRepository.verifySessionRole()
    }

    MinyaTheme {
        val sessionState by authRepository.sessionState.collectAsStateWithLifecycle()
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
                    expectedRole = UserRole.CUSTOMER,
                    badgeText = badgeText,
                    phoneSubtitle = stringResource(R.string.customer_auth_phone_subtitle),
                )
            }

            is SessionState.SignedIn -> {
                if (state.session.role == UserRole.CUSTOMER) {
                    val homeViewModel: CustomerHomeViewModel = viewModel(
                        factory = object : ViewModelProvider.Factory {
                            @Suppress("UNCHECKED_CAST")
                            override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                                return CustomerHomeViewModel(authRepository = authRepository) as T
                            }
                        },
                    )
                    CustomerHomeScreen(viewModel = homeViewModel)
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
