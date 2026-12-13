package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.UserProfile
import com.minyadelivery.core.domain.UserRole
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request

@Serializable
private data class MeResponseDto(
    val role: String,
    val name: String = "",
    @SerialName("city_id") val cityId: String? = null,
    val phone: String? = null,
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
                        phone = dto.phone?.takeIf { it.isNotBlank() },
                    ),
                )
            }
        } catch (ioe: IOException) {
            logger?.log("GET /v1/me transport_error corr=$corrId")
            Result.failure(ServerErrorMapper.mapTransportError(ioe))
        }
    }
}
