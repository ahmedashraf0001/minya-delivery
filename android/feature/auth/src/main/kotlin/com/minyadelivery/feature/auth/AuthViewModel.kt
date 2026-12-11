package com.minyadelivery.feature.auth

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.Clock
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.SystemClock
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class AuthStep {
    PHONE,
    OTP,
}

sealed interface AuthUiError {
    data object InvalidPhone : AuthUiError
    data object InvalidOtp : AuthUiError
    data object ExpiredOtp : AuthUiError
    data class TooManyAttempts(val retryAfterSeconds: Int? = null) : AuthUiError
    data object UserNotRegistered : AuthUiError
    data object WrongAccountRole : AuthUiError
    data object Offline : AuthUiError
    data object NotConfigured : AuthUiError
    data class ServerError(val correlationId: String? = null) : AuthUiError
}

data class AuthUiState(
    val step: AuthStep = AuthStep.PHONE,
    val phoneInput: String = "",
    val canonicalPhone: String? = null,
    val otpInput: String = "",
    val isSubmitting: Boolean = false,
    val resendSecondsRemaining: Int = 0,
    val smsConsentRequestId: Int = 0,
    val error: AuthUiError? = null,
)

class AuthViewModel(
    private val authRepository: AuthRepository,
    private val savedStateHandle: SavedStateHandle,
    private val clock: Clock = SystemClock,
    private val resendCooldownSeconds: Int = 60,
) : ViewModel() {

    private var countdownJob: Job? = null

    private val _uiState = MutableStateFlow(restoreState())
    val uiState: StateFlow<AuthUiState> = _uiState.asStateFlow()

    init {
        val targetMs = savedStateHandle.get<Long>(KEY_RESEND_AT_MS) ?: 0L
        if (_uiState.value.step == AuthStep.OTP && targetMs > clock.nowEpochMs()) {
            startCountdown(targetMs)
        }
        viewModelScope.launch {
            authRepository.sessionNotice.collect { notice ->
                if (notice != null) {
                    _uiState.update { it.copy(error = mapError(notice)) }
                    authRepository.consumeSessionNotice()
                }
            }
        }
    }

    fun onPhoneChanged(value: String) {
        val sanitized = PhoneRules.toWesternDigits(value).filter { ch ->
            ch.isDigit() || ch == '+' || ch == ' ' || ch == '-'
        }.take(18)
        savedStateHandle[KEY_PHONE_INPUT] = sanitized
        _uiState.update { it.copy(phoneInput = sanitized, error = null) }
    }

    fun onSubmitPhone() {
        val current = _uiState.value
        if (current.isSubmitting) return

        val canonical = PhoneRules.normalizeEgyptianInput(current.phoneInput)
        if (canonical == null) {
            _uiState.update { it.copy(error = AuthUiError.InvalidPhone) }
            return
        }

        _uiState.update { it.copy(isSubmitting = true, error = null) }
        viewModelScope.launch {
            val result = authRepository.sendOtp(canonical)
            result.fold(
                onSuccess = {
                    val targetMs = clock.nowEpochMs() + resendCooldownSeconds * 1000L
                    val nextRequestId = _uiState.value.smsConsentRequestId + 1
                    savedStateHandle[KEY_STEP] = AuthStep.OTP.name
                    savedStateHandle[KEY_CANONICAL_PHONE] = canonical
                    savedStateHandle[KEY_OTP_INPUT] = ""
                    savedStateHandle[KEY_RESEND_AT_MS] = targetMs
                    savedStateHandle[KEY_SMS_CONSENT_REQ_ID] = nextRequestId
                    _uiState.update {
                        it.copy(
                            step = AuthStep.OTP,
                            canonicalPhone = canonical,
                            otpInput = "",
                            isSubmitting = false,
                            resendSecondsRemaining = resendCooldownSeconds,
                            smsConsentRequestId = nextRequestId,
                            error = null,
                        )
                    }
                    startCountdown(targetMs)
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            isSubmitting = false,
                            error = mapError(err),
                        )
                    }
                },
            )
        }
    }

    fun onOtpChanged(value: String) {
        val digits = PhoneRules.toWesternDigits(value).filter { it.isDigit() }.take(OTP_LENGTH)
        savedStateHandle[KEY_OTP_INPUT] = digits
        _uiState.update { it.copy(otpInput = digits, error = null) }
    }

    fun onSubmitOtp() {
        val current = _uiState.value
        if (current.isSubmitting) return
        val phone = current.canonicalPhone ?: return
        if (current.otpInput.length != OTP_LENGTH) {
            _uiState.update { it.copy(error = AuthUiError.InvalidOtp) }
            return
        }

        _uiState.update { it.copy(isSubmitting = true, error = null) }
        viewModelScope.launch {
            val result = authRepository.verifyOtp(phone, current.otpInput)
            result.fold(
                onSuccess = {
                    countdownJob?.cancel()
                    savedStateHandle[KEY_STEP] = AuthStep.PHONE.name
                    savedStateHandle[KEY_PHONE_INPUT] = ""
                    savedStateHandle[KEY_CANONICAL_PHONE] = null
                    savedStateHandle[KEY_OTP_INPUT] = ""
                    savedStateHandle[KEY_RESEND_AT_MS] = 0L
                    savedStateHandle[KEY_SMS_CONSENT_REQ_ID] = 0
                    _uiState.value = AuthUiState()
                },
                onFailure = { err ->
                    if (err is AuthError.WrongAccountRole) {
                        countdownJob?.cancel()
                        savedStateHandle[KEY_STEP] = AuthStep.PHONE.name
                        savedStateHandle[KEY_OTP_INPUT] = ""
                        savedStateHandle[KEY_RESEND_AT_MS] = 0L
                        _uiState.update {
                            it.copy(
                                step = AuthStep.PHONE,
                                otpInput = "",
                                resendSecondsRemaining = 0,
                                isSubmitting = false,
                                error = AuthUiError.WrongAccountRole,
                            )
                        }
                    } else {
                        // Keep typed OTP digits on OTP/network failures so the user can inspect or edit.
                        _uiState.update {
                            it.copy(
                                isSubmitting = false,
                                error = mapError(err),
                            )
                        }
                    }
                },
            )
        }
    }

    fun onResendOtp() {
        val current = _uiState.value
        if (current.isSubmitting || current.resendSecondsRemaining > 0) return
        val phone = current.canonicalPhone ?: return

        _uiState.update { it.copy(isSubmitting = true, error = null) }
        viewModelScope.launch {
            val result = authRepository.sendOtp(phone)
            result.fold(
                onSuccess = {
                    val targetMs = clock.nowEpochMs() + resendCooldownSeconds * 1000L
                    val nextRequestId = _uiState.value.smsConsentRequestId + 1
                    savedStateHandle[KEY_RESEND_AT_MS] = targetMs
                    savedStateHandle[KEY_SMS_CONSENT_REQ_ID] = nextRequestId
                    _uiState.update {
                        it.copy(
                            isSubmitting = false,
                            resendSecondsRemaining = resendCooldownSeconds,
                            smsConsentRequestId = nextRequestId,
                            error = null,
                        )
                    }
                    startCountdown(targetMs)
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            isSubmitting = false,
                            error = mapError(err),
                        )
                    }
                },
            )
        }
    }

    fun onChangePhone() {
        countdownJob?.cancel()
        savedStateHandle[KEY_STEP] = AuthStep.PHONE.name
        savedStateHandle[KEY_OTP_INPUT] = ""
        savedStateHandle[KEY_RESEND_AT_MS] = 0L
        _uiState.update {
            it.copy(
                step = AuthStep.PHONE,
                otpInput = "",
                resendSecondsRemaining = 0,
                isSubmitting = false,
                error = null,
            )
        }
    }

    fun onSmsMessageReceived(smsBody: String) {
        if (_uiState.value.step != AuthStep.OTP) return
        val extracted = PhoneRules.extractOtpCode(smsBody) ?: return
        onOtpChanged(extracted)
    }

    private fun restoreState(): AuthUiState {
        val stepName = savedStateHandle.get<String>(KEY_STEP)
        val step = runCatching { AuthStep.valueOf(stepName ?: AuthStep.PHONE.name) }
            .getOrDefault(AuthStep.PHONE)
        val phoneInput = savedStateHandle.get<String>(KEY_PHONE_INPUT).orEmpty()
        val canonicalPhone = savedStateHandle.get<String>(KEY_CANONICAL_PHONE)
        val otpInput = savedStateHandle.get<String>(KEY_OTP_INPUT).orEmpty()
        val targetMs = savedStateHandle.get<Long>(KEY_RESEND_AT_MS) ?: 0L
        val consentReqId = savedStateHandle.get<Int>(KEY_SMS_CONSENT_REQ_ID) ?: 0
        val remaining = if (step == AuthStep.OTP) computeRemainingSeconds(targetMs) else 0
        return AuthUiState(
            step = step,
            phoneInput = phoneInput,
            canonicalPhone = canonicalPhone,
            otpInput = otpInput,
            resendSecondsRemaining = remaining,
            smsConsentRequestId = consentReqId,
        )
    }

    private fun computeRemainingSeconds(targetEpochMs: Long): Int {
        val diff = targetEpochMs - clock.nowEpochMs()
        if (diff <= 0L) return 0
        return ((diff + 999L) / 1000L).toInt()
    }

    private fun startCountdown(targetEpochMs: Long) {
        countdownJob?.cancel()
        countdownJob = viewModelScope.launch {
            while (true) {
                val remaining = computeRemainingSeconds(targetEpochMs)
                _uiState.update { it.copy(resendSecondsRemaining = remaining) }
                if (remaining <= 0) break
                delay(1_000L)
            }
        }
    }

    private fun mapError(err: Throwable): AuthUiError = when (err) {
        is AuthError.InvalidPhone -> AuthUiError.InvalidPhone
        is AuthError.InvalidOtp -> AuthUiError.InvalidOtp
        is AuthError.ExpiredOtp -> AuthUiError.ExpiredOtp
        is AuthError.TooManyAttempts -> AuthUiError.TooManyAttempts(err.retryAfterSeconds)
        is AuthError.UserNotRegistered -> AuthUiError.UserNotRegistered
        is AuthError.WrongAccountRole -> AuthUiError.WrongAccountRole
        is AuthError.Offline, is AuthError.Timeout -> AuthUiError.Offline
        is AuthError.NotConfigured -> AuthUiError.NotConfigured
        is AuthError.ServerError -> AuthUiError.ServerError(err.correlationId)
        is AuthError.RefreshRejected -> AuthUiError.ServerError()
        else -> AuthUiError.ServerError()
    }

    companion object {
        const val OTP_LENGTH = 6
        private const val KEY_STEP = "auth_step"
        private const val KEY_PHONE_INPUT = "auth_phone_input"
        private const val KEY_CANONICAL_PHONE = "auth_canonical_phone"
        private const val KEY_OTP_INPUT = "auth_otp_input"
        private const val KEY_RESEND_AT_MS = "auth_resend_at_ms"
        private const val KEY_SMS_CONSENT_REQ_ID = "auth_sms_consent_req_id"
    }
}
