package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.UserProfile
import com.minyadelivery.core.domain.UserRole
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

data class ApiConfig(
    val apiBaseUrl: String,
    val supabaseUrl: String,
    val supabasePublishableKey: String,
)

sealed interface TokenResult {
    data class Token(val accessToken: String) : TokenResult
    data object SignedOut : TokenResult
    data class Failure(val error: ApiError) : TokenResult
}

interface AccessTokenProvider {
    suspend fun currentAccessToken(): TokenResult
    suspend fun refreshAccessToken(failedAccessToken: String): TokenResult
}

interface ProfileFetcher {
    suspend fun fetchMe(accessToken: String): Result<UserProfile>
}

fun interface RequestLogger {
    fun log(message: String)
}

object MinyaHttpClientFactory {
    fun create(
        connectTimeoutSeconds: Long = 10,
        readTimeoutSeconds: Long = 15,
        writeTimeoutSeconds: Long = 15,
        callTimeoutSeconds: Long = 25,
        retryOnConnectionFailure: Boolean = true,
    ): OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(connectTimeoutSeconds, TimeUnit.SECONDS)
        .readTimeout(readTimeoutSeconds, TimeUnit.SECONDS)
        .writeTimeout(writeTimeoutSeconds, TimeUnit.SECONDS)
        .callTimeout(callTimeoutSeconds, TimeUnit.SECONDS)
        .retryOnConnectionFailure(retryOnConnectionFailure)
        .build()
}

class MinyaNetworkStack(
    private val config: ApiConfig,
    private val logger: RequestLogger? = null,
) {
    private val httpClient: OkHttpClient = MinyaHttpClientFactory.create()

    val authClient: SupabaseAuthClient = SupabaseAuthClient(
        config = config,
        httpClient = httpClient,
        logger = logger,
    )

    val profileClient: MinyaProfileClient = MinyaProfileClient(
        config = config,
        httpClient = httpClient,
        logger = logger,
    )

    fun createApiClient(tokenProvider: AccessTokenProvider): MinyaApiClient = MinyaApiClient(
        config = config,
        httpClient = httpClient,
        tokenProvider = tokenProvider,
        logger = logger,
    )
}

private val networkJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    encodeDefaults = true
}

private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
private val CORRELATION_ID_RE = Regex("^[A-Za-z0-9._-]{8,64}$")

private fun validCorrelationId(supplied: String?): String {
    val trimmed = supplied?.trim()
    return if (trimmed != null && CORRELATION_ID_RE.matches(trimmed)) {
        trimmed
    } else {
        UUID.randomUUID().toString()
    }
}

object ServerErrorMapper {
    fun mapHttpError(
        statusCode: Int,
        rawBody: String?,
        correlationId: String?,
        retryAfterHeader: String?,
    ): ApiError {
        val parsed = parseErrorEnvelope(rawBody)
        val code = parsed?.code
        val detail = parsed?.detail
        val resolvedCorrelationId = correlationId ?: parsed?.correlationIdFromDetail

        // Map by server error code first (including on 403) before status-code fallbacks.
        if (code != null) {
            return when {
                code.startsWith("invalid_payload:") -> ApiError.InvalidPayload(
                    field = code.removePrefix("invalid_payload:"),
                    detail = detail?.toDetailString(),
                    correlationId = resolvedCorrelationId,
                )

                code == "unauthenticated" -> ApiError.Unauthenticated(resolvedCorrelationId)
                code == "transition_not_allowed" -> ApiError.TransitionNotAllowed(resolvedCorrelationId)
                code == "not_found" -> ApiError.NotFound(resolvedCorrelationId)
                code == "method_not_allowed" -> ApiError.MethodNotAllowed(resolvedCorrelationId)
                code == "version_conflict" -> ApiError.VersionConflict(
                    detail = detail?.toDetailString(),
                    correlationId = resolvedCorrelationId,
                )

                code == "idempotency_mismatch" -> ApiError.IdempotencyMismatch(resolvedCorrelationId)
                code == "payload_too_large" -> ApiError.PayloadTooLarge(resolvedCorrelationId)
                code.startsWith("guard_failed:") -> ApiError.GuardFailed(
                    reason = code.removePrefix("guard_failed:"),
                    correlationId = resolvedCorrelationId,
                )

                code == "rate_limited" -> ApiError.RateLimited(
                    retryAfterSeconds = extractRetryAfter(detail, retryAfterHeader),
                    correlationId = resolvedCorrelationId,
                )

                code == "internal" -> ApiError.ServerInternal(resolvedCorrelationId)
                else -> ApiError.Unexpected(statusCode, code, resolvedCorrelationId)
            }
        }

        return when {
            statusCode == 401 -> ApiError.Unauthenticated(resolvedCorrelationId)
            statusCode == 404 -> ApiError.NotFound(resolvedCorrelationId)
            statusCode == 405 -> ApiError.MethodNotAllowed(resolvedCorrelationId)
            statusCode == 413 -> ApiError.PayloadTooLarge(resolvedCorrelationId)
            statusCode == 429 -> ApiError.RateLimited(
                retryAfterSeconds = extractRetryAfter(detail, retryAfterHeader),
                correlationId = resolvedCorrelationId,
            )

            statusCode >= 500 -> ApiError.ServerInternal(resolvedCorrelationId)
            else -> ApiError.Unexpected(statusCode, null, resolvedCorrelationId)
        }
    }

    fun mapTransportError(error: IOException): ApiError = when (error) {
        is SocketTimeoutException -> ApiError.Timeout
        else -> ApiError.Offline
    }

    private fun extractRetryAfter(detail: JsonElement?, retryAfterHeader: String?): Int? {
        val fromDetail = (detail as? JsonObject)
            ?.get("retry_after_seconds")
            ?.jsonPrimitive
            ?.intOrNull
        val fromHeader = retryAfterHeader?.trim()?.toIntOrNull()
        return fromDetail ?: fromHeader
    }

    private data class ParsedEnvelope(
        val code: String?,
        val detail: JsonElement?,
        val correlationIdFromDetail: String?,
    )

    private fun parseErrorEnvelope(rawBody: String?): ParsedEnvelope? {
        if (rawBody.isNullOrBlank()) return null
        return runCatching {
            val root = networkJson.parseToJsonElement(rawBody).jsonObject
            val errorObj = root["error"]?.jsonObject ?: return null
            val code = errorObj["code"]?.jsonPrimitive?.content
            val detail = errorObj["detail"]
            val corrId = (detail as? JsonObject)?.get("correlation_id")?.jsonPrimitive?.content
            ParsedEnvelope(code = code, detail = detail, correlationIdFromDetail = corrId)
        }.getOrNull()
    }

    private fun JsonElement.toDetailString(): String? = when (this) {
        is JsonNull -> null
        is JsonPrimitive -> content
        else -> toString()
    }
}

@Serializable
private data class MeResponseDto(
    val role: String,
    val name: String = "",
    @SerialName("city_id") val cityId: String? = null,
)

class MinyaProfileClient(
    private val config: ApiConfig,
    private val httpClient: OkHttpClient,
    private val logger: RequestLogger? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : ProfileFetcher {
    override suspend fun fetchMe(accessToken: String): Result<UserProfile> = withContext(ioDispatcher) {
        val baseUrl = config.apiBaseUrl.trim().trimEnd('/')
        if (baseUrl.isEmpty()) {
            return@withContext Result.failure(ApiError.NotConfigured)
        }
        val corrId = UUID.randomUUID().toString()
        val request = Request.Builder()
            .url("$baseUrl/v1/me")
            .header("Accept", "application/json")
            .header("X-Correlation-Id", corrId)
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()

        try {
            httpClient.newCall(request).execute().use { response ->
                val respCorr = response.header("X-Correlation-Id") ?: corrId
                logger?.log("GET /v1/me status=${response.code} corr=$respCorr")
                val bodyText = response.body.string()
                if (!response.isSuccessful) {
                    return@withContext Result.failure(
                        ServerErrorMapper.mapHttpError(
                            statusCode = response.code,
                            rawBody = bodyText,
                            correlationId = respCorr,
                            retryAfterHeader = response.header("Retry-After"),
                        ),
                    )
                }
                val dto = try {
                    networkJson.decodeFromString<MeResponseDto>(bodyText)
                } catch (_: Exception) {
                    return@withContext Result.failure(ApiError.ServerInternal(respCorr))
                }
                val role = UserRole.fromWire(dto.role)
                    ?: return@withContext Result.failure(ApiError.ServerInternal(respCorr))
                Result.success(
                    UserProfile(
                        role = role,
                        name = dto.name,
                        cityId = dto.cityId,
                    ),
                )
            }
        } catch (ioe: IOException) {
            logger?.log("GET /v1/me transport_error corr=$corrId")
            Result.failure(ServerErrorMapper.mapTransportError(ioe))
        }
    }
}

class MinyaApiClient(
    private val config: ApiConfig,
    private val httpClient: OkHttpClient,
    private val tokenProvider: AccessTokenProvider,
    private val logger: RequestLogger? = null,
) {
    suspend fun get(
        path: String,
        correlationId: String? = null,
    ): Result<String> = executeRequest(
        method = "GET",
        path = path,
        jsonBody = null,
        idempotencyKey = null,
        correlationId = correlationId,
    )

    suspend fun post(
        path: String,
        jsonBody: String,
        idempotencyKey: String? = null,
        correlationId: String? = null,
    ): Result<String> = executeRequest(
        method = "POST",
        path = path,
        jsonBody = jsonBody,
        idempotencyKey = idempotencyKey,
        correlationId = correlationId,
    )

    private suspend fun executeRequest(
        method: String,
        path: String,
        jsonBody: String?,
        idempotencyKey: String?,
        correlationId: String?,
    ): Result<String> {
        val baseUrl = config.apiBaseUrl.trim().trimEnd('/')
        if (baseUrl.isEmpty()) {
            return Result.failure(ApiError.NotConfigured)
        }
        val normalizedPath = if (path.startsWith("/")) path else "/$path"
        val corrId = validCorrelationId(correlationId)

        val initialToken = when (val tokRes = tokenProvider.currentAccessToken()) {
            is TokenResult.Token -> tokRes.accessToken
            TokenResult.SignedOut -> null
            is TokenResult.Failure -> return Result.failure(tokRes.error)
        }

        val firstAttempt = performOnce(
            url = "$baseUrl$normalizedPath",
            pathForLog = normalizedPath,
            method = method,
            jsonBody = jsonBody,
            idempotencyKey = idempotencyKey,
            correlationId = corrId,
            bearerToken = initialToken,
        )

        if (firstAttempt.isFailure && firstAttempt.exceptionOrNull() is ApiError.Unauthenticated && initialToken != null) {
            return when (val refreshed = tokenProvider.refreshAccessToken(initialToken)) {
                is TokenResult.Token -> performOnce(
                    url = "$baseUrl$normalizedPath",
                    pathForLog = normalizedPath,
                    method = method,
                    jsonBody = jsonBody,
                    idempotencyKey = idempotencyKey,
                    correlationId = corrId,
                    bearerToken = refreshed.accessToken,
                )

                is TokenResult.Failure -> Result.failure(refreshed.error)
                TokenResult.SignedOut -> firstAttempt
            }
        }
        return firstAttempt
    }

    private suspend fun performOnce(
        url: String,
        pathForLog: String,
        method: String,
        jsonBody: String?,
        idempotencyKey: String?,
        correlationId: String,
        bearerToken: String?,
    ): Result<String> = withContext(Dispatchers.IO) {
        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("X-Correlation-Id", correlationId)

        if (!bearerToken.isNullOrBlank()) {
            builder.header("Authorization", "Bearer $bearerToken")
        }
        if (!idempotencyKey.isNullOrBlank()) {
            builder.header("Idempotency-Key", idempotencyKey.trim())
        }

        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post((jsonBody ?: "{}").toRequestBody(JSON_MEDIA_TYPE))
            else -> error("Unsupported HTTP method: $method")
        }

        try {
            httpClient.newCall(builder.build()).execute().use { response ->
                val respCorr = response.header("X-Correlation-Id") ?: correlationId
                logger?.log("$method $pathForLog status=${response.code} corr=$respCorr")
                val bodyText = response.body.string()
                if (response.isSuccessful) {
                    Result.success(bodyText)
                } else {
                    Result.failure(
                        ServerErrorMapper.mapHttpError(
                            statusCode = response.code,
                            rawBody = bodyText,
                            correlationId = respCorr,
                            retryAfterHeader = response.header("Retry-After"),
                        ),
                    )
                }
            }
        } catch (ioe: IOException) {
            logger?.log("$method $pathForLog transport_error corr=$correlationId")
            Result.failure(ServerErrorMapper.mapTransportError(ioe))
        }
    }
}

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
