package com.minyadelivery.feature.auth

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.PhoneCheck
import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.PhoneRules
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

enum class PhoneCheckError { INVALID_PHONE, TOO_MANY, OFFLINE, SERVER }

data class PhoneConfirmUiState(
    val phoneInput: String = "",
    val check: PhoneCheck? = null,
    val busy: Boolean = false,
    val error: PhoneCheckError? = null,
)

/**
 * The number is confirmed by a WhatsApp message the person sends from it. While the code is out the screen asks the
 * server every few seconds; once the number shows up the session gets it and the app moves on by itself.
 */
class PhoneConfirmViewModel(
    private val phoneCheckApi: PhoneCheckApi,
    private val authRepository: AuthRepository,
    private val pollMs: Long = 3_000L,
) : ViewModel() {
    private val _uiState = MutableStateFlow(PhoneConfirmUiState())
    val uiState: StateFlow<PhoneConfirmUiState> = _uiState.asStateFlow()
    private var polling: Job? = null

    fun onPhoneChanged(text: String) = _uiState.update { it.copy(phoneInput = text.take(16), error = null) }

    fun onSubmit() {
        val state = _uiState.value
        if (state.busy) return
        val phone = PhoneRules.normalizeEgyptianInput(state.phoneInput)
        if (phone == null) {
            _uiState.update { it.copy(error = PhoneCheckError.INVALID_PHONE) }
            return
        }
        _uiState.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            phoneCheckApi.startPhoneCheck(phone).fold(
                onSuccess = { check -> _uiState.update { it.copy(busy = false, check = check) } },
                onFailure = { err ->
                    val error = when (err) {
                        is ApiError.InvalidPayload -> PhoneCheckError.INVALID_PHONE
                        is ApiError.RateLimited -> PhoneCheckError.TOO_MANY
                        is ApiError.Offline, is ApiError.Timeout -> PhoneCheckError.OFFLINE
                        else -> PhoneCheckError.SERVER
                    }
                    _uiState.update { it.copy(busy = false, error = error) }
                },
            )
        }
    }

    fun onChangeNumber() {
        polling?.cancel()
        _uiState.update { it.copy(check = null, error = null) }
    }

    /** Asks for the confirmed number while the screen is visible (the person comes back from WhatsApp). */
    fun setVisible(visible: Boolean) {
        polling?.cancel()
        if (!visible) return
        polling = viewModelScope.launch {
            while (isActive) {
                if (_uiState.value.check != null) authRepository.refreshConfirmedPhone()
                delay(pollMs)
            }
        }
    }
}

@Composable
fun PhoneConfirmScreen(
    viewModel: PhoneConfirmViewModel,
    badgeText: String,
    onSignOut: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val colors = MinyaTheme.colors
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            when (event) {
                androidx.lifecycle.Lifecycle.Event.ON_RESUME -> viewModel.setVisible(true)
                androidx.lifecycle.Lifecycle.Event.ON_PAUSE -> viewModel.setVisible(false)
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            viewModel.setVisible(false)
        }
    }

    Column(
        modifier
            .fillMaxSize()
            .background(colors.bg)
            .imePadding()
            .navigationBarsPadding()
            .testTag("phone_confirm"),
    ) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            YellowHeaderField(
                badgeText = badgeText,
                title = stringResource(if (state.check == null) R.string.phone_title else R.string.phone_send_title),
                titleStyle = MinyaTheme.typography.screenQuestion,
                showRider = false,
            )
            AnimatedContent(targetState = state.check, label = "phone_step") { check ->
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
                    verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s16),
                ) {
                    if (check == null) {
                        Text(stringResource(R.string.phone_subtitle), style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.riseIn(0))
                        MinyaTextField(
                            value = state.phoneInput,
                            onValueChange = viewModel::onPhoneChanged,
                            label = stringResource(R.string.auth_phone_label),
                            placeholder = stringResource(R.string.auth_phone_placeholder),
                            isError = state.error == PhoneCheckError.INVALID_PHONE,
                            enabled = !state.busy,
                            forceLtrInput = true,
                            inputModifier = Modifier.testTag("phone_input"),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { viewModel.onSubmit() }),
                        )
                    } else {
                        Text(stringResource(R.string.phone_send_body), style = MinyaTheme.typography.body, color = colors.ink2, modifier = Modifier.riseIn(0))
                        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                            Text(
                                PhoneRules.formatForDisplay(check.phone),
                                style = MinyaTheme.typography.tabularBody,
                                color = colors.ink,
                                modifier = Modifier.riseIn(1),
                            )
                        }
                        Text(
                            stringResource(R.string.phone_code, check.code),
                            style = MinyaTheme.typography.largeNumber,
                            color = colors.ink,
                            modifier = Modifier.riseIn(1).testTag("phone_code"),
                        )
                        Text(stringResource(R.string.phone_waiting), style = MinyaTheme.typography.secondary, color = colors.ink2, modifier = Modifier.riseIn(2))
                        TextLinkButton(stringResource(R.string.phone_change), viewModel::onChangeNumber, Modifier.testTag("phone_change"))
                    }
                    state.error?.let { err ->
                        val (title, body) = when (err) {
                            PhoneCheckError.INVALID_PHONE -> stringResource(R.string.auth_err_invalid_phone_title) to stringResource(R.string.phone_err_invalid_body)
                            PhoneCheckError.TOO_MANY -> stringResource(R.string.auth_err_too_many_title) to stringResource(R.string.auth_err_too_many_body_generic)
                            PhoneCheckError.OFFLINE -> stringResource(R.string.auth_err_offline_title) to stringResource(R.string.auth_err_offline_body)
                            PhoneCheckError.SERVER -> stringResource(R.string.auth_err_server_title) to stringResource(R.string.auth_err_server_body)
                        }
                        StatusMessageBanner(
                            tone = if (err == PhoneCheckError.OFFLINE) MessageTone.OFFLINE else MessageTone.ERROR,
                            title = title,
                            body = body,
                            modifier = Modifier.testTag("phone_error"),
                        )
                    }
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(MinyaSpacing.screenMargin), verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8)) {
            val check = state.check
            if (check == null) {
                PrimaryButton(
                    text = stringResource(R.string.phone_submit),
                    onClick = viewModel::onSubmit,
                    loading = state.busy,
                    modifier = Modifier.fillMaxWidth().testTag("phone_submit"),
                )
            } else {
                PrimaryButton(
                    text = stringResource(R.string.phone_open_whatsapp),
                    onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(check.whatsappLink))) } },
                    modifier = Modifier.fillMaxWidth().testTag("phone_open_whatsapp"),
                )
            }
            TextLinkButton(stringResource(R.string.auth_role_check_sign_out), onSignOut, Modifier.testTag("phone_sign_out"))
        }
    }
}
