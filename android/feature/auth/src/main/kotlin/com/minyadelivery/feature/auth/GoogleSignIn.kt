package com.minyadelivery.feature.auth

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.minyadelivery.core.designsystem.components.GoogleMark
import com.minyadelivery.core.designsystem.components.MessageTone
import com.minyadelivery.core.designsystem.components.NumberedSteps
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.components.SceneOrderTiles
import com.minyadelivery.core.designsystem.components.SceneRider
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.SetupField
import com.minyadelivery.core.designsystem.components.SetupFinePrint
import com.minyadelivery.core.designsystem.components.SetupScreen
import com.minyadelivery.core.designsystem.components.StatusMessageBanner
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.UserRole
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.security.SecureRandom

/** A Google ID token and the raw nonce whose hash is inside it. */
data class GoogleIdResult(val idToken: String, val rawNonce: String)

/** Asks the phone for a Google account. Swapped for a fake in UI tests. */
fun interface GoogleIdSource {
    suspend fun request(context: Context): Result<GoogleIdResult>
}

/** The real source: Credential Manager explicit Google sign-in button flow. */
class CredentialManagerGoogleIdSource(private val serverClientId: String) : GoogleIdSource {
    override suspend fun request(context: Context): Result<GoogleIdResult> {
        if (serverClientId.isBlank()) return Result.failure(AuthError.NotConfigured)
        val activityContext = context.findActivity() ?: context
        val rawNonce = ByteArray(16).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
        val hashed = MessageDigest.getInstance("SHA-256").digest(rawNonce.toByteArray()).joinToString("") { "%02x".format(it) }
        val option = GetSignInWithGoogleOption.Builder(serverClientId)
            .setNonce(hashed)
            .build()
        return try {
            val response = CredentialManager.create(activityContext)
                .getCredential(activityContext, GetCredentialRequest.Builder().addCredentialOption(option).build())
            val credential = response.credential
            if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                Result.success(GoogleIdResult(GoogleIdTokenCredential.createFrom(credential.data).idToken, rawNonce))
            } else {
                Result.failure(AuthError.ServerError())
            }
        } catch (_: GetCredentialCancellationException) {
            Result.failure(AuthError.GoogleCancelled)
        } catch (e: NoCredentialException) {
            Log.w("GoogleSignIn", "NoCredentialException: ${e.message}")
            Result.failure(AuthError.NoGoogleAccount)
        } catch (e: GetCredentialProviderConfigurationException) {
            Log.w("GoogleSignIn", "ProviderConfigurationException: ${e.message}")
            Result.failure(AuthError.NotConfigured)
        } catch (e: GetCredentialInterruptedException) {
            Log.w("GoogleSignIn", "InterruptedException: ${e.message}")
            Result.failure(AuthError.Offline)
        } catch (e: GetCredentialException) {
            Log.w("GoogleSignIn", "GetCredentialException(${e.type}): ${e.message}")
            Result.failure(AuthError.ServerError())
        } catch (e: Exception) {
            Log.w("GoogleSignIn", "Unexpected credential error: ${e::class.java.simpleName}")
            Result.failure(AuthError.Offline)
        }
    }
}

/** The privacy page served by the API's own host, or null when no API address is set. */
fun privacyUrl(apiBaseUrl: String): String? =
    apiBaseUrl.trim().trimEnd('/').takeIf { it.startsWith("http") }?.let { "$it/privacy" }

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

data class GoogleSignInUiState(val busy: Boolean = false, val error: AuthError? = null)

class GoogleSignInViewModel(private val authRepository: AuthRepository) : ViewModel() {
    private val _uiState = MutableStateFlow(GoogleSignInUiState(error = authRepository.sessionNotice.value))
    val uiState: StateFlow<GoogleSignInUiState> = _uiState.asStateFlow()

    fun signIn(fetch: suspend () -> Result<GoogleIdResult>) {
        if (_uiState.value.busy) return
        authRepository.consumeSessionNotice()
        _uiState.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            val id = fetch().getOrElse { err ->
                // Closing the account picker is not an error worth a banner.
                _uiState.update { it.copy(busy = false, error = (err as? AuthError)?.takeIf { e -> e != AuthError.GoogleCancelled }) }
                return@launch
            }
            val result = authRepository.signInWithGoogle(id.idToken, id.rawNonce)
            _uiState.update { it.copy(busy = false, error = result.exceptionOrNull() as? AuthError ?: result.exceptionOrNull()?.let { AuthError.ServerError() }) }
        }
    }
}

/**
 * The first screen (design/setup): what the app does on the yellow field over the riding scene, how it works in three
 * steps, and one button, "continue with Google". An error takes the place of the steps.
 */
@Composable
fun GoogleSignInScreen(
    viewModel: GoogleSignInViewModel,
    expectedRole: UserRole,
    badgeText: String,
    title: String,
    subtitle: String,
    steps: List<Pair<String, String>>,
    finePrint: String,
    idSource: GoogleIdSource,
    modifier: Modifier = Modifier,
    privacyUrl: String? = null,
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    SetupScreen(
        field = {
            SetupField(badge = badgeText, title = title, subtitle = subtitle, sceneHeight = 180.dp) {
                SceneOrderTiles(courier = expectedRole == UserRole.COURIER)
                SceneRoad()
                SceneRider(position = 0.5f, width = 196.dp)
            }
        },
        title = null,
        body = null,
        modifier = modifier,
        content = {
            val error = state.error
            if (error != null) {
                AuthErrorMessage(error, expectedRole, Modifier.testTag("auth_status_banner"))
            } else {
                NumberedSteps(steps)
            }
        },
    ) {
        PrimaryButton(
            text = stringResource(if (state.busy) R.string.auth_google_busy else R.string.auth_google_button),
            onClick = { viewModel.signIn { idSource.request(context) } },
            loading = state.busy,
            leading = { GoogleMark() },
            modifier = Modifier.fillMaxWidth().testTag("auth_google_button"),
        )
        SetupFinePrint(
            text = finePrint,
            link = privacyUrl?.let { stringResource(R.string.auth_privacy) },
            onLink = privacyUrl?.let { url ->
                {
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                    Unit
                }
            },
        )
    }
}

@Composable
internal fun AuthErrorMessage(error: AuthError, expectedRole: UserRole, modifier: Modifier = Modifier) {
    val (title, body) = when (error) {
        AuthError.WrongAccountRole -> if (expectedRole == UserRole.COURIER) {
            stringResource(R.string.auth_err_wrong_role_courier_title) to stringResource(R.string.auth_err_google_courier_body)
        } else {
            stringResource(R.string.auth_err_wrong_role_customer_title) to stringResource(R.string.auth_err_wrong_role_customer_body)
        }
        AuthError.Offline, AuthError.Timeout -> stringResource(R.string.auth_err_offline_title) to stringResource(R.string.auth_err_google_offline_body)
        AuthError.NoGoogleAccount -> stringResource(R.string.auth_err_no_google_account_title) to stringResource(R.string.auth_err_no_google_account_body)
        AuthError.NotConfigured -> stringResource(R.string.auth_err_not_configured_title) to stringResource(R.string.auth_err_not_configured_body)
        is AuthError.TooManyAttempts -> stringResource(R.string.auth_err_too_many_title) to stringResource(R.string.auth_err_too_many_body_generic)
        AuthError.RefreshRejected -> stringResource(R.string.auth_err_google_rejected_title) to stringResource(R.string.auth_err_google_rejected_body)
        else -> stringResource(R.string.auth_err_server_title) to stringResource(R.string.auth_err_server_body)
    }
    StatusMessageBanner(
        tone = if (error == AuthError.Offline || error == AuthError.Timeout) MessageTone.OFFLINE else MessageTone.ERROR,
        title = title,
        body = body,
        modifier = modifier,
    )
}
