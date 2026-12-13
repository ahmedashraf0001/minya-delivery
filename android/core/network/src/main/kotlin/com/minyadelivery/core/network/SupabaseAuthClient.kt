package com.minyadelivery.core.network

import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthSession
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
private data class SendOtpRequest(
    val phone: String,
    @SerialName("create_user") val createUser: Boolean,
)

@Serializable
private data class VerifyOtpRequest(
    val phone: String,
    val token: String,
    val type: String = "sms",
)

@Serializable
private data class IdTokenRequest(
    val provider: String,
    @SerialName("id_token") val idToken: String,
    val nonce: String? = null,
)

@Serializable
private data class RefreshTokenRequest(
    @SerialName("refresh_token") val refreshToken: String,
)

@Serializable
private data class SupabaseUserDto(
    val id: String = "",
    val phone: String = "",
)

@Serializable
private data class SupabaseSessionDto(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("expires_in") val expiresIn: Long = 3600L,
    @SerialName("expires_at") val expiresAt: Long? = null,
    val user: SupabaseUserDto? = null,
)

private enum class AuthEndpoint {
    SEND_OTP,
    VERIFY_OTP,
    ID_TOKEN,
    REFRESH_TOKEN,
    SIGN_OUT,
}

class SupabaseAuthClient(
    private val config: ApiConfig,
    httpClient: OkHttpClient,
    private val logger: RequestLogger? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    // Auth POSTs (/otp, /verify, /token, /logout) must never be silently retried on connection failure.
    private val authHttpClient: OkHttpClient = httpClient.newBuilder()
        .retryOnConnectionFailure(false)
        .build()

    suspend fun sendOtp(canonicalPhone: String, createUser: Boolean = true): Result<Unit> {
        val body = networkJson.encodeToString(
            SendOtpRequest(phone = canonicalPhone, createUser = createUser),
        )
        return executeAuthPost(
            endpoint = AuthEndpoint.SEND_OTP,
            path = "/auth/v1/otp",
            jsonBody = body,
            bearerToken = null,
            createUser = createUser,
        ).map {}
    }

    suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> {
        val body = networkJson.encodeToString(VerifyOtpRequest(phone = canonicalPhone, token = code))
        return executeAuthPost(
            endpoint = AuthEndpoint.VERIFY_OTP,
            path = "/auth/v1/verify",
            jsonBody = body,
            bearerToken = null,
        ).mapCatching { responseBody ->
            parseSession(responseBody, fallbackPhone = canonicalPhone)
        }
    }

    /** Google sign-in: Supabase checks the ID token against the Google client and returns a session. */
    suspend fun signInWithIdToken(idToken: String, rawNonce: String?): Result<AuthSession> {
        val body = networkJson.encodeToString(IdTokenRequest(provider = "google", idToken = idToken, nonce = rawNonce))
        return executeAuthPost(
            endpoint = AuthEndpoint.ID_TOKEN,
            path = "/auth/v1/token?grant_type=id_token",
            jsonBody = body,
            bearerToken = null,
        ).mapCatching { responseBody ->
            parseSession(responseBody, fallbackPhone = "")
        }
    }

    suspend fun refreshSession(refreshToken: String): Result<AuthSession> {
        val body = networkJson.encodeToString(RefreshTokenRequest(refreshToken = refreshToken))
        return executeAuthPost(
            endpoint = AuthEndpoint.REFRESH_TOKEN,
            path = "/auth/v1/token?grant_type=refresh_token",
            jsonBody = body,
            bearerToken = null,
        ).mapCatching { responseBody ->
            parseSession(responseBody, fallbackPhone = "")
        }
    }

    suspend fun signOut(accessToken: String): Result<Unit> = executeAuthPost(
        endpoint = AuthEndpoint.SIGN_OUT,
        path = "/auth/v1/logout",
        jsonBody = "{}",
        bearerToken = accessToken,
    ).map {}

    private fun parseSession(responseBody: String, fallbackPhone: String): AuthSession {
        val dto = try {
            networkJson.decodeFromString<SupabaseSessionDto>(responseBody)
        } catch (_: Exception) {
            throw AuthError.ServerError()
        }
        val expiresAt = dto.expiresAt ?: (System.currentTimeMillis() / 1000L + dto.expiresIn)
        val phone = dto.user?.phone?.takeIf { it.isNotBlank() } ?: fallbackPhone
        return AuthSession(
            accessToken = dto.accessToken,
            refreshToken = dto.refreshToken,
            expiresAtEpochSeconds = expiresAt,
            userId = dto.user?.id.orEmpty(),
            phone = phone,
        )
    }

    private suspend fun executeAuthPost(
        endpoint: AuthEndpoint,
        path: String,
        jsonBody: String,
        bearerToken: String?,
        createUser: Boolean = true,
    ): Result<String> = withContext(ioDispatcher) {
        val baseUrl = config.supabaseUrl.trim().trimEnd('/')
        val publishableKey = config.supabasePublishableKey.trim()
        if (baseUrl.isEmpty() || publishableKey.isEmpty()) {
            return@withContext Result.failure(AuthError.NotConfigured)
        }
        val corrId = UUID.randomUUID().toString()
        val pathOnly = path.substringBefore('?')
        val builder = Request.Builder()
            .url("$baseUrl$path")
            .header("Accept", "application/json")
            .header("apikey", publishableKey)
            .header("X-Correlation-Id", corrId)
            .post(jsonBody.toRequestBody(JSON_MEDIA_TYPE))

        if (!bearerToken.isNullOrBlank()) {
            builder.header("Authorization", "Bearer $bearerToken")
        }

        try {
            authHttpClient.newCall(builder.build()).execute().use { response ->
                val respCorr = response.header("X-Correlation-Id") ?: corrId
                logger?.log("POST $pathOnly status=${response.code} corr=$respCorr")
                val bodyText = response.body.string()
                if (response.isSuccessful) {
                    Result.success(bodyText)
                } else {
                    Result.failure(
                        mapAuthHttpError(
                            endpoint = endpoint,
                            statusCode = response.code,
                            rawBody = bodyText,
                            retryAfterHeader = response.header("Retry-After"),
                            correlationId = respCorr,
                            createUser = createUser,
                        ),
                    )
                }
            }
        } catch (_: SocketTimeoutException) {
            logger?.log("POST $pathOnly timeout corr=$corrId")
            Result.failure(AuthError.Timeout)
        } catch (_: IOException) {
            logger?.log("POST $pathOnly transport_error corr=$corrId")
            Result.failure(AuthError.Offline)
        }
    }

    private fun mapAuthHttpError(
        endpoint: AuthEndpoint,
        statusCode: Int,
        rawBody: String?,
        retryAfterHeader: String?,
        correlationId: String?,
        createUser: Boolean,
    ): AuthError {
        val root = rawBody?.takeIf { it.isNotBlank() }?.let {
            runCatching { networkJson.parseToJsonElement(it).jsonObject }.getOrNull()
        }
        val errorCode = root?.get("error_code")?.jsonPrimitive?.content?.lowercase().orEmpty()
        val errorField = root?.get("error")?.jsonPrimitive?.content?.lowercase().orEmpty()
        val msg = (root?.get("msg") ?: root?.get("error_description") ?: root?.get("message"))
            ?.jsonPrimitive?.content?.lowercase().orEmpty()
        val retryAfter = retryAfterHeader?.trim()?.toIntOrNull()

        if (statusCode == 429 || errorCode.contains("rate_limit")) {
            return AuthError.TooManyAttempts(retryAfter)
        }
        if (statusCode >= 500) {
            return AuthError.ServerError(correlationId)
        }

        return when (endpoint) {
            AuthEndpoint.SEND_OTP -> when {
                !createUser && (
                    errorCode == "otp_disabled" ||
                        errorCode == "user_not_found" ||
                        errorCode == "signup_disabled"
                    ) -> AuthError.UserNotRegistered

                errorCode == "validation_failed" ||
                    msg.contains("invalid_egyptian_mobile") ||
                    (statusCode == 400 && errorCode.isEmpty() && msg.contains("phone")) -> AuthError.InvalidPhone

                else -> AuthError.ServerError(correlationId)
            }

            AuthEndpoint.VERIFY_OTP -> when {
                errorCode == "otp_expired" -> AuthError.ExpiredOtp
                errorCode == "otp_invalid" || errorCode == "invalid_credentials" -> AuthError.InvalidOtp
                errorCode == "validation_failed" -> if (msg.contains("phone")) {
                    AuthError.InvalidPhone
                } else {
                    AuthError.InvalidOtp
                }

                errorCode.isEmpty() && msg.contains("expired") -> AuthError.ExpiredOtp
                errorCode.isEmpty() && (statusCode == 401 || statusCode == 403) -> AuthError.InvalidOtp
                else -> AuthError.ServerError(correlationId)
            }

            AuthEndpoint.ID_TOKEN -> when {
                statusCode == 400 || statusCode == 401 || statusCode == 403 -> AuthError.RefreshRejected
                else -> AuthError.ServerError(correlationId)
            }

            AuthEndpoint.REFRESH_TOKEN -> when {
                errorCode in REFRESH_REJECTED_CODES ||
                    errorField == "invalid_grant" ||
                    (errorCode.isEmpty() && (statusCode == 401 || statusCode == 403)) -> AuthError.RefreshRejected

                else -> AuthError.ServerError(correlationId)
            }

            AuthEndpoint.SIGN_OUT -> when {
                errorCode in REFRESH_REJECTED_CODES ||
                    statusCode == 401 ||
                    statusCode == 403 -> AuthError.RefreshRejected

                else -> AuthError.ServerError(correlationId)
            }
        }
    }

    private companion object {
        val REFRESH_REJECTED_CODES = setOf(
            "refresh_token_not_found",
            "refresh_token_already_used",
            "invalid_refresh_token",
            "session_not_found",
            "session_expired",
            "user_banned",
            "bad_jwt",
        )
    }
}
