package com.minyadelivery.feature.auth

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import com.minyadelivery.core.designsystem.components.ScenePhone
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SceneSendingMessage
import com.minyadelivery.core.designsystem.components.SceneTick
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.SetupScreen
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.TextLinkButton
import com.minyadelivery.core.designsystem.components.WaitingLine
import com.minyadelivery.core.designsystem.components.riseIn
import com.minyadelivery.core.designsystem.theme.MinyaRadii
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
 * server every few seconds; after opening WhatsApp it keeps checking briefly in the background so a notification can
 * bring the person back as soon as the webhook confirms it.
 */
class PhoneConfirmViewModel(
    private val phoneCheckApi: PhoneCheckApi,
    private val authRepository: AuthRepository,
    private val pollMs: Long = 3_000L,
    private val awayPollWindowMs: Long = 120_000L,
    private val onConfirmedAway: () -> Unit = {},
) : ViewModel() {
    private val _uiState = MutableStateFlow(PhoneConfirmUiState())
    val uiState: StateFlow<PhoneConfirmUiState> = _uiState.asStateFlow()
    private var polling: Job? = null
    private var visible = false
    private var awayPollBudgetMs = 0L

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
        awayPollBudgetMs = 0L
        polling?.cancel()
        _uiState.update { it.copy(check = null, error = null) }
    }

    /** Keeps polling briefly after leaving for WhatsApp so the confirmation notification can appear promptly. */
    fun onOpenedWhatsApp() {
        if (_uiState.value.check == null) return
        awayPollBudgetMs = awayPollWindowMs
        if (!visible) restartPolling()
    }

    /** Asks for the confirmed number while visible, or while within the post-WhatsApp background window. */
    fun setVisible(visible: Boolean) {
        this.visible = visible
        if (visible) awayPollBudgetMs = 0L
        restartPolling()
    }

    private fun restartPolling() {
        polling?.cancel()
        if (!visible && awayPollBudgetMs <= 0L) return
        val inForeground = visible
        polling = viewModelScope.launch {
            if (!inForeground) delay(pollMs)
            while (isActive && _uiState.value.check != null) {
                val confirmed = authRepository.refreshConfirmedPhone().getOrNull()
                if (!confirmed.isNullOrBlank()) {
                    awayPollBudgetMs = 0L
                    if (!visible) onConfirmedAway()
                    break
                }
                if (!inForeground) {
                    awayPollBudgetMs = (awayPollBudgetMs - pollMs).coerceAtLeast(0L)
                    if (awayPollBudgetMs <= 0L) break
                }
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
    val launchWhatsApp = {
        viewModel.uiState.value.check?.let { activeCheck ->
            viewModel.onOpenedWhatsApp()
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(activeCheck.whatsappLink))) }
        }
        Unit
    }
    val notificationPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        launchWhatsApp()
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            when (event) {
                androidx.lifecycle.Lifecycle.Event.ON_RESUME -> {
                    PhoneConfirmNotification.cancel(context.applicationContext)
                    viewModel.setVisible(true)
                }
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

    val error = state.error
    SetupScreen(
        field = {
            SetupField(badge = stringResource(R.string.phone_badge)) {
                if (state.check == null) {
                    ScenePhone(Modifier.align(Alignment.BottomCenter).padding(bottom = 26.dp))
                } else {
                    SceneSendingMessage()
                }
                SceneRoad(moving = false)
            }
        },
        title = stringResource(if (state.check == null) R.string.phone_title else R.string.phone_send_title),
        body = state.check.let { check ->
            if (check == null) stringResource(R.string.phone_subtitle) else stringResource(R.string.phone_send_from, PhoneRules.formatForDisplay(check.phone))
        },
        modifier = modifier.imePadding().testTag("phone_confirm"),
        content = {
            AnimatedContent(targetState = state.check, label = "phone_step") { check ->
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (check == null) {
                        MinyaTextField(
                            value = state.phoneInput,
                            onValueChange = viewModel::onPhoneChanged,
                            label = stringResource(R.string.auth_phone_label),
                            placeholder = stringResource(R.string.auth_phone_placeholder),
                            isError = error == PhoneCheckError.INVALID_PHONE,
                            enabled = !state.busy,
                            forceLtrInput = true,
                            modifier = Modifier.riseIn(2),
                            inputModifier = Modifier.testTag("phone_input"),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { viewModel.onSubmit() }),
                        )
                    } else {
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .riseIn(2)
                                .clip(RoundedCornerShape(MinyaRadii.card))
                                .background(colors.paper)
                                .padding(MinyaSpacing.s16),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(stringResource(R.string.phone_code_label), style = MinyaTheme.typography.secondary, color = colors.ink2)
                            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                                Text(
                                    check.code,
                                    style = MinyaTheme.typography.largeNumber.copy(letterSpacing = 6.sp),
                                    color = colors.ink,
                                    modifier = Modifier.testTag("phone_code"),
                                )
                            }
                        }
                        WaitingLine(stringResource(R.string.phone_waiting), Modifier.riseIn(3))
                    }
                }
            }
            error?.let { err ->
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
        },
    ) {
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
                onClick = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !PhoneConfirmNotification.hasPermission(context)) {
                        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        launchWhatsApp()
                    }
                },
                modifier = Modifier.fillMaxWidth().testTag("phone_open_whatsapp"),
            )
            TextLinkButton(stringResource(R.string.phone_change), viewModel::onChangeNumber, Modifier.fillMaxWidth().testTag("phone_change"))
        }
        TextLinkButton(stringResource(R.string.auth_role_check_sign_out), onSignOut, Modifier.fillMaxWidth().testTag("phone_sign_out"))
    }
}

/**
 * A short moment after the number is confirmed: the tick draws itself and the rider rides on. One button goes on to the
 * app; it is shown once, right after confirming.
 */
@Composable
fun PhoneConfirmedScreen(
    body: String,
    action: String,
    onContinue: () -> Unit,
    modifier: Modifier = Modifier,
) {
    SetupScreen(
        field = {
            SetupField {
                SceneTick(Modifier.align(Alignment.Center).padding(bottom = 40.dp))
                SceneRoad()
                SceneRider(position = 0.02f)
            }
        },
        title = stringResource(R.string.phone_done_title),
        body = body,
        modifier = modifier.testTag("phone_confirmed"),
    ) {
        PrimaryButton(text = action, onClick = onContinue, modifier = Modifier.fillMaxWidth().testTag("phone_confirmed_continue"))
    }
}
