package com.minyadelivery.core.network

import com.minyadelivery.core.domain.AppConfig
import com.minyadelivery.core.domain.AppConfigApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.OffsetDateTime

@Serializable
internal data class AppConfigDto(
    @SerialName("min_customer_version") val minCustomerVersion: Int = 1,
    @SerialName("min_courier_version") val minCourierVersion: Int = 1,
    @SerialName("open_now") val openNow: Boolean = true,
    @SerialName("opens_at") val opensAt: String? = null,
    @SerialName("open_minute") val openMinute: Int? = null,
    @SerialName("close_minute") val closeMinute: Int? = null,
)

internal fun AppConfigDto.toDomain() = AppConfig(
    minCustomerVersion = minCustomerVersion,
    minCourierVersion = minCourierVersion,
    openNow = openNow,
    opensAtMs = opensAt?.let { runCatching { OffsetDateTime.parse(it.replace(' ', 'T')).toInstant().toEpochMilli() }.getOrNull() },
    openMinute = openMinute,
    closeMinute = closeMinute,
)

/** GET /v1/app: works signed in or out. */
class MinyaAppClient(private val apiClient: MinyaApiClient) : AppConfigApi {
    override suspend fun getAppConfig(): Result<AppConfig> =
        apiClient.get("/v1/app").mapCatching { networkJson.decodeFromString<AppConfigDto>(it).toDomain() }

    override suspend fun registerDevice(token: String): Result<Unit> =
        apiClient.post("/v1/devices", networkJson.encodeToString(DeviceDto("android", token))).map { }
}

@Serializable
private data class DeviceDto(val platform: String, val token: String)
