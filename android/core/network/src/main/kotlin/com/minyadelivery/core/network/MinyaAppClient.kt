package com.minyadelivery.core.network

import com.minyadelivery.core.domain.AppConfig
import com.minyadelivery.core.domain.AppConfigApi
import com.minyadelivery.core.domain.PhoneCheck
import com.minyadelivery.core.domain.PhoneCheckApi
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
class MinyaAppClient(private val apiClient: MinyaApiClient) : AppConfigApi, PhoneCheckApi {
    override suspend fun startPhoneCheck(phone: String): Result<PhoneCheck> =
        apiClient.post("/v1/me/phone", networkJson.encodeToString(PhoneDto(phone))).mapCatching {
            val dto = networkJson.decodeFromString<PhoneCheckDto>(it)
            PhoneCheck(phone = dto.phone, code = dto.code, whatsappLink = dto.link)
        }

    override suspend fun getAppConfig(): Result<AppConfig> =
        apiClient.get("/v1/app").mapCatching { networkJson.decodeFromString<AppConfigDto>(it).toDomain() }

    override suspend fun registerDevice(token: String): Result<Unit> =
        apiClient.post("/v1/devices", networkJson.encodeToString(DeviceDto("android", token))).map { }
}

@Serializable
private data class PhoneDto(val phone: String)

@Serializable
private data class PhoneCheckDto(val phone: String, val code: String, val link: String)

@Serializable
private data class DeviceDto(val platform: String, val token: String)
