package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.UserProfile
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient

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

    fun createOrderClient(apiClient: MinyaApiClient): MinyaOrderClient = MinyaOrderClient(
        apiClient = apiClient,
        uploadHttpClient = httpClient,
        logger = logger,
    )

    fun createAppClient(apiClient: MinyaApiClient): MinyaAppClient = MinyaAppClient(apiClient)

    fun createLiveOrderClient(apiClient: MinyaApiClient): LiveOrderClient =
        LiveOrderClient(apiClient = apiClient, httpClient = httpClient, config = config)

    fun createCourierClient(apiClient: MinyaApiClient): MinyaCourierClient {
        val orders = createOrderClient(apiClient)
        return MinyaCourierClient(
            apiClient = apiClient,
            uploader = { url, type, bytes -> orders.uploadPhotoBytes(url, type, bytes) },
            downloader = { url -> downloadSmallImage(httpClient, url) },
        )
    }

    fun createCourierLiveClient(apiClient: MinyaApiClient): CourierLiveClient =
        CourierLiveClient(apiClient = apiClient, httpClient = httpClient, config = config)
}

@OptIn(ExperimentalSerializationApi::class)
internal val networkJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    encodeDefaults = true
    explicitNulls = false
}

internal val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
private val CORRELATION_ID_RE = Regex("^[A-Za-z0-9._-]{8,64}$")

internal fun validCorrelationId(supplied: String?): String {
    val trimmed = supplied?.trim()
    return if (trimmed != null && CORRELATION_ID_RE.matches(trimmed)) {
        trimmed
    } else {
        UUID.randomUUID().toString()
    }
}

private const val MAX_IMAGE_BYTES = 2_000_000L

/** A face photo from a signed storage link or Google: https only, at most 2 MB, no auth header. */
internal suspend fun downloadSmallImage(client: okhttp3.OkHttpClient, url: String): Result<ByteArray> =
    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        runCatching {
            require(url.startsWith("https://")) { "https only" }
            val request = okhttp3.Request.Builder().url(url).get().build()
            client.newCall(request).execute().use { response ->
                check(response.isSuccessful) { "status ${response.code}" }
                val body = response.body
                check(body.contentLength() <= MAX_IMAGE_BYTES) { "too big" }
                // InputStream.readNBytes needs API 33: read by hand, stopping past the cap.
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                body.byteStream().use { input ->
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        check(out.size() <= MAX_IMAGE_BYTES) { "too big" }
                    }
                }
                out.toByteArray()
            }
        }
    }
