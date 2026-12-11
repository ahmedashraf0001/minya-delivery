package com.minyadelivery.feature.auth

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.google.android.gms.auth.api.phone.SmsRetriever
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.MinyaTextField
import com.minyadelivery.core.designsystem.components.OtpCodeField
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SecondaryButton
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.designsystem.components.YellowHeaderField
import com.minyadelivery.core.designsystem.theme.MinyaSpacing
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.UserRole
import java.util.Locale

@Composable
fun AuthScreen(
    viewModel: AuthViewModel,
    expectedRole: UserRole,
    badgeText: String,
    phoneSubtitle: String,
    modifier: Modifier = Modifier,
    startSmsConsent: (Context) -> Unit = { ctx ->
        SmsRetriever.getClient(ctx).startSmsUserConsent(null)
    },
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    SmsUserConsentEffect(
        enabled = state.step == AuthStep.OTP,
        requestKey = state.smsConsentRequestId,
        onSmsReceived = viewModel::onSmsMessageReceived,
        startConsent = startSmsConsent,
    )

    AuthScreenContent(
        state = state,
        expectedRole = expectedRole,
        badgeText = badgeText,
        phoneSubtitle = phoneSubtitle,
        onPhoneChanged = viewModel::onPhoneChanged,
        onSubmitPhone = viewModel::onSubmitPhone,
        onOtpChanged = viewModel::onOtpChanged,
        onSubmitOtp = viewModel::onSubmitOtp,
        onResendOtp = viewModel::onResendOtp,
        onChangePhone = viewModel::onChangePhone,
        modifier = modifier,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AuthScreenContent(
    state: AuthUiState,
    expectedRole: UserRole,
    badgeText: String,
    phoneSubtitle: String,
    onPhoneChanged: (String) -> Unit,
    onSubmitPhone: () -> Unit,
    onOtpChanged: (String) -> Unit,
    onSubmitOtp: () -> Unit,
    onResendOtp: () -> Unit,
    onChangePhone: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MinyaTheme.colors
    val isPhoneStep = state.step == AuthStep.PHONE

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bg)
            .imePadding()
            .navigationBarsPadding(),
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            YellowHeaderField(
                badgeText = badgeText,
                title = stringResource(
                    if (isPhoneStep) R.string.auth_phone_title else R.string.auth_otp_title,
                ),
                titleStyle = MinyaTheme.typography.screenQuestion,
                showRider = isPhoneStep,
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(
                        horizontal = MinyaSpacing.screenMargin,
                        vertical = if (isPhoneStep) MinyaSpacing.s16 else MinyaSpacing.s12,
                    ),
                verticalArrangement = Arrangement.spacedBy(
                    if (isPhoneStep) MinyaSpacing.s16 else MinyaSpacing.s12,
                ),
            ) {
                if (isPhoneStep) {
                    Text(
                        text = phoneSubtitle,
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )

                    MinyaTextField(
                        value = state.phoneInput,
                        onValueChange = onPhoneChanged,
                        label = stringResource(R.string.auth_phone_label),
                        placeholder = stringResource(R.string.auth_phone_placeholder),
                        prefix = "+20",
                        isError = state.error is AuthUiError.InvalidPhone ||
                            state.error is AuthUiError.UserNotRegistered,
                        enabled = !state.isSubmitting,
                        forceLtrInput = true,
                        inputModifier = Modifier.testTag("auth_phone_input"),
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Phone,
                            imeAction = ImeAction.Done,
                        ),
                        keyboardActions = KeyboardActions(onDone = { onSubmitPhone() }),
                    )

                    state.error?.let { err ->
                        AuthErrorBanner(
                            error = err,
                            expectedRole = expectedRole,
                            modifier = Modifier.testTag("auth_status_banner"),
                        )
                    }
                } else {
                    Text(
                        text = stringResource(R.string.auth_otp_subtitle),
                        style = MinyaTheme.typography.body,
                        color = colors.ink2,
                    )

                    // Phone summary row on warm paper ground (no nested card inside card)
                    val formattedPhone = state.canonicalPhone?.let(PhoneRules::formatForDisplay)
                        ?: state.phoneInput
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8, Alignment.CenterVertically),
                    ) {
                        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                            Text(
                                text = formattedPhone,
                                style = MinyaTheme.typography.tabularBody,
                                color = colors.ink,
                                modifier = Modifier.align(Alignment.CenterVertically),
                            )
                        }
                        SecondaryButton(
                            text = stringResource(R.string.auth_otp_change_phone),
                            onClick = onChangePhone,
                            enabled = !state.isSubmitting,
                            modifier = Modifier.testTag("auth_change_phone"),
                        )
                    }
                    HorizontalDivider(thickness = 1.dp, color = colors.divider)

                    OtpCodeField(
                        code = state.otpInput,
                        onCodeChange = onOtpChanged,
                        label = stringResource(R.string.auth_otp_label),
                        isError = state.error is AuthUiError.InvalidOtp || state.error is AuthUiError.ExpiredOtp,
                        enabled = !state.isSubmitting,
                        onDone = onSubmitOtp,
                        inputModifier = Modifier.testTag("auth_otp_input"),
                    )

                    state.error?.let { err ->
                        AuthErrorBanner(
                            error = err,
                            expectedRole = expectedRole,
                            modifier = Modifier.testTag("auth_status_banner"),
                        )
                    }

                    // Resend countdown row
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(MinyaSpacing.s8, Alignment.CenterVertically),
                    ) {
                        if (state.resendSecondsRemaining > 0) {
                            val formattedTimer = formatCountdown(state.resendSecondsRemaining)
                            Text(
                                text = stringResource(R.string.auth_otp_countdown, formattedTimer),
                                style = MinyaTheme.typography.secondaryTabular,
                                color = colors.ink2,
                                modifier = Modifier.align(Alignment.CenterVertically),
                            )
                        }
                        SecondaryButton(
                            text = stringResource(R.string.auth_otp_resend),
                            onClick = onResendOtp,
                            enabled = !state.isSubmitting && state.resendSecondsRemaining == 0,
                            modifier = Modifier.testTag("auth_resend_otp"),
                        )
                    }
                }
            }
        }

        // Tactile bottom primary CTA with 3dp closing lip
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MinyaSpacing.screenMargin, vertical = MinyaSpacing.s16),
        ) {
            if (isPhoneStep) {
                PrimaryButton(
                    text = stringResource(
                        if (state.isSubmitting) R.string.auth_phone_submitting else R.string.auth_phone_submit,
                    ),
                    onClick = onSubmitPhone,
                    enabled = state.phoneInput.isNotBlank() && !state.isSubmitting,
                    loading = state.isSubmitting,
                    modifier = Modifier.testTag("auth_submit_phone"),
                )
            } else {
                PrimaryButton(
                    text = stringResource(
                        if (state.isSubmitting) R.string.auth_otp_submitting else R.string.auth_otp_submit,
                    ),
                    onClick = onSubmitOtp,
                    enabled = state.otpInput.length == AuthViewModel.OTP_LENGTH && !state.isSubmitting,
                    loading = state.isSubmitting,
                    modifier = Modifier.testTag("auth_submit_otp"),
                )
            }
        }
    }
}

@Composable
private fun AuthErrorBanner(
    error: AuthUiError,
    expectedRole: UserRole,
    modifier: Modifier = Modifier,
) {
    val tone = if (error is AuthUiError.Offline) MessageTone.OFFLINE else MessageTone.ERROR
    val (title, body) = when (error) {
        AuthUiError.InvalidPhone -> Pair(
            stringResource(R.string.auth_err_invalid_phone_title),
            stringResource(R.string.auth_err_invalid_phone_body),
        )
        AuthUiError.InvalidOtp -> Pair(
            stringResource(R.string.auth_err_invalid_otp_title),
            stringResource(R.string.auth_err_invalid_otp_body),
        )
        AuthUiError.ExpiredOtp -> Pair(
            stringResource(R.string.auth_err_expired_otp_title),
            stringResource(R.string.auth_err_expired_otp_body),
        )
        is AuthUiError.TooManyAttempts -> Pair(
            stringResource(R.string.auth_err_too_many_title),
            if (error.retryAfterSeconds != null) {
                stringResource(R.string.auth_err_too_many_body_seconds, error.retryAfterSeconds)
            } else {
                stringResource(R.string.auth_err_too_many_body_generic)
            },
        )
        AuthUiError.UserNotRegistered -> Pair(
            stringResource(R.string.auth_err_courier_not_registered_title),
            stringResource(R.string.auth_err_courier_not_registered_body),
        )
        AuthUiError.WrongAccountRole -> if (expectedRole == UserRole.COURIER) {
            Pair(
                stringResource(R.string.auth_err_wrong_role_courier_title),
                stringResource(R.string.auth_err_wrong_role_courier_body),
            )
        } else {
            Pair(
                stringResource(R.string.auth_err_wrong_role_customer_title),
                stringResource(R.string.auth_err_wrong_role_customer_body),
            )
        }
        AuthUiError.Offline -> Pair(
            stringResource(R.string.auth_err_offline_title),
            stringResource(R.string.auth_err_offline_body),
        )
        AuthUiError.NotConfigured -> Pair(
            stringResource(R.string.auth_err_not_configured_title),
            stringResource(R.string.auth_err_not_configured_body),
        )
        is AuthUiError.ServerError -> Pair(
            stringResource(R.string.auth_err_server_title),
            stringResource(R.string.auth_err_server_body),
        )
    }

    StatusMessageBanner(
        tone = tone,
        title = title,
        body = body,
        modifier = modifier,
    )
}

private fun formatCountdown(totalSeconds: Int): String {
    val minutes = totalSeconds / 60
    val seconds = totalSeconds % 60
    return String.format(Locale.US, "%d:%02d", minutes, seconds)
}
