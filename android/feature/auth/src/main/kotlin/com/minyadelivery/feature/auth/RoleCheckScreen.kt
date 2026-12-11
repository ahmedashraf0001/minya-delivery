package com.minyadelivery.feature.auth

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthRepository
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class RoleCheckUiState(
    val isChecking: Boolean = false,
)

class RoleCheckViewModel(
    private val authRepository: AuthRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(RoleCheckUiState())
    val uiState: StateFlow<RoleCheckUiState> = _uiState.asStateFlow()

    fun retry() {
        if (_uiState.value.isChecking) return
        _uiState.update { it.copy(isChecking = true) }
        viewModelScope.launch {
            try {
                authRepository.verifySessionRole()
            } finally {
                _uiState.update { it.copy(isChecking = false) }
            }
        }
    }

    fun signOut() {
        if (_uiState.value.isChecking) return
        _uiState.update { it.copy(isChecking = true) }
        viewModelScope.launch {
            try {
                authRepository.signOut()
            } finally {
                _uiState.update { it.copy(isChecking = false) }
            }
        }
    }
}

fun observeNetworkReturn(context: Context): Flow<Unit> = callbackFlow {
    val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    if (cm == null) {
        awaitClose {}
        return@callbackFlow
    }

    val initialCaps = runCatching { cm.getNetworkCapabilities(cm.activeNetwork) }.getOrNull()
    val initiallyConnected = initialCaps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    val wasDisconnected = AtomicBoolean(!initiallyConnected)

    val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            if (wasDisconnected.compareAndSet(true, false)) {
                trySend(Unit)
            }
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            if (networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                if (wasDisconnected.compareAndSet(true, false)) {
                    trySend(Unit)
                }
            }
        }

        override fun onLost(network: Network) {
            wasDisconnected.set(true)
        }

        override fun onUnavailable() {
            wasDisconnected.set(true)
        }
    }

    val registered = runCatching { cm.registerDefaultNetworkCallback(callback) }.isSuccess
    awaitClose {
        if (registered) {
            runCatching { cm.unregisterNetworkCallback(callback) }
        }
    }
}

@Composable
fun RoleCheckScreen(
    viewModel: RoleCheckViewModel,
    badgeText: String,
    modifier: Modifier = Modifier,
    networkReturnFlow: Flow<Unit>? = null,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val effectiveNetworkFlow = remember(networkReturnFlow, context) {
        networkReturnFlow ?: observeNetworkReturn(context)
    }

    LaunchedEffect(effectiveNetworkFlow) {
        effectiveNetworkFlow.collect {
            viewModel.retry()
        }
    }

    RoleCheckScreenContent(
        state = state,
        badgeText = badgeText,
        onRetry = viewModel::retry,
        onSignOut = viewModel::signOut,
        modifier = modifier,
    )
}

@Composable
fun RoleCheckScreenContent(
    state: RoleCheckUiState,
    badgeText: String,
    onRetry: () -> Unit,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .navigationBarsPadding()
            .testTag("role_check_root"),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            YellowHeaderField(
                badgeText = badgeText,
                title = stringResource(R.string.auth_role_check_title),
                titleStyle = MinyaTheme.typography.screenQuestion,
                showRider = false,
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(
                        horizontal = MinyaSpacing.screenMargin,
                        vertical = MinyaSpacing.s16,
                    ),
                verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
            ) {
                StatusMessageBanner(
                    tone = MessageTone.OFFLINE,
                    title = stringResource(R.string.auth_role_check_banner_title),
                    body = stringResource(R.string.auth_role_check_banner_body),
                    modifier = Modifier.testTag("role_check_banner"),
                )

                SecondaryButton(
                    text = stringResource(R.string.auth_role_check_sign_out),
                    onClick = onSignOut,
                    enabled = !state.isChecking,
                    modifier = Modifier.testTag("role_check_sign_out"),
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
        ) {
            PrimaryButton(
                text = stringResource(
                    if (state.isChecking) R.string.auth_role_check_retrying else R.string.auth_role_check_retry,
                ),
                onClick = onRetry,
                enabled = !state.isChecking,
                loading = state.isChecking,
                modifier = Modifier.testTag("role_check_retry"),
            )
        }
    }
}
