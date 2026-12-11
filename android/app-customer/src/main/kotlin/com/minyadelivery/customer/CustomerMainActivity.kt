package com.minyadelivery.customer

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.AuthScreen
import com.minyadelivery.feature.auth.AuthViewModel
import com.minyadelivery.feature.auth.RoleCheckScreen
import com.minyadelivery.feature.auth.RoleCheckViewModel
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import kotlinx.coroutines.flow.Flow

class CustomerMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as CustomerApplication).container
        setContent {
            CustomerAppRoot(
                authRepository = container.authRepository,
                orderApi = container.orderApi,
                draftStore = container.draftStore,
                courierTracker = container.courierTracker,
                streetRouterSource = container.streetRouterSource,
            )
        }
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
    draftStore: OrderDraftStore,
    networkReturnFlow: Flow<Unit>? = null,
    courierTracker: CourierTracker? = null,
    streetRouterSource: StreetRouterSource? = null,
) {
    LaunchedEffect(authRepository) {
        authRepository.verifySessionRole()
    }

    MinyaTheme {
        val sessionScope: SessionScope = viewModel()
        val sessionState by authRepository.sessionState.collectAsStateWithLifecycle()
        val badgeText = "${stringResource(R.string.app_name)} · ${stringResource(R.string.town_name)}"

        when (val state = sessionState) {
            SessionState.SignedOut -> {
                SideEffect { sessionScope.close() }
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
                    key(state.session.userId) {
                        val owner = sessionScope.ownerFor(state.session.userId, draftStore)
                        CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
                            CustomerHomeScreen(
                                authRepository = authRepository,
                                orderApi = orderApi,
                                draftStore = owner.draftStore,
                                courierTracker = courierTracker,
                                streetRouterSource = streetRouterSource,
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
}
