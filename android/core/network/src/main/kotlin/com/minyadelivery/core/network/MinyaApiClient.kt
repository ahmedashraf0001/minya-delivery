package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import java.io.IOException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class MinyaApiClient(
    private val config: ApiConfig,
    private val httpClient: OkHttpClient,
    private val tokenProvider: AccessTokenProvider,
    private val logger: RequestLogger? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    /** Server clock minus phone clock, from the last answer's Date header (second precision). */
    @Volatile
    var serverSkewMs: Long = 0
        private set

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

    suspend fun put(
        path: String,
        jsonBody: String,
        correlationId: String? = null,
    ): Result<String> = executeRequest(
        method = "PUT",
        path = path,
        jsonBody = jsonBody,
        idempotencyKey = null,
        correlationId = correlationId,
    )

    suspend fun delete(
        path: String,
        correlationId: String? = null,
    ): Result<String> = executeRequest(
        method = "DELETE",
        path = path,
        jsonBody = null,
        idempotencyKey = null,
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
    ): Result<String> = withContext(ioDispatcher) {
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
            "PUT" -> builder.put((jsonBody ?: "{}").toRequestBody(JSON_MEDIA_TYPE))
            "DELETE" -> builder.delete()
            else -> error("Unsupported HTTP method: $method")
        }

        try {
            httpClient.newCall(builder.build()).execute().use { response ->
                val respCorr = response.header("X-Correlation-Id") ?: correlationId
                response.headers.getDate("Date")?.let { serverSkewMs = it.time - System.currentTimeMillis() }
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
