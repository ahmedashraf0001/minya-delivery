package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierCurrent
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.UploadSlot
import java.time.OffsetDateTime
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
private data class CourierOfferDto(
    val id: String,
    val version: Int,
    @SerialName("offer_expires_at") val offerExpiresAt: String,
    @SerialName("zone_name") val zoneName: String,
    @SerialName("address_street") val addressStreet: String? = null,
    @SerialName("request_text") val requestText: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("allowed_actions") val allowedActions: List<String> = emptyList(),
)

@Serializable
private data class CourierOrderDto(
    val id: String,
    val state: String,
    val version: Int,
    @SerialName("customer_name") val customerName: String? = null,
    @SerialName("customer_phone") val customerPhone: String? = null,
    @SerialName("zone_name") val zoneName: String,
    @SerialName("address_street") val addressStreet: String,
    @SerialName("address_landmark") val addressLandmark: String? = null,
    @SerialName("address_point") val addressPoint: JsonElement? = null,
    @SerialName("request_text") val requestText: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("purchase_point") val purchasePoint: JsonElement? = null,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("quoted_price_piastres") val quotedPricePiastres: Long? = null,
    @SerialName("approved_price_piastres") val approvedPricePiastres: Long? = null,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("payment_state") val paymentState: String,
    @SerialName("amount_due_piastres") val amountDuePiastres: Long? = null,
    @SerialName("collected_piastres") val collectedPiastres: Long? = null,
    @SerialName("allowed_actions") val allowedActions: List<String> = emptyList(),
)

@Serializable
private data class CourierCurrentDto(val offer: CourierOfferDto? = null, val order: CourierOrderDto? = null)

@Serializable
private data class CourierUploadRequestDto(
    @SerialName("content_type") val contentType: String,
    @SerialName("size_bytes") val sizeBytes: Long,
)

@Serializable
private data class CourierUploadSlotDto(
    @SerialName("order_id") val orderId: String,
    val path: String,
    @SerialName("upload_url") val uploadUrl: String,
    @SerialName("expires_at") val expiresAt: String,
)

/** docs/COURIER_API.md over the shared client: bearer token, correlation id, typed errors. */
class MinyaCourierClient(
    private val apiClient: MinyaApiClient,
    private val uploader: suspend (url: String, contentType: String, bytes: ByteArray) -> Result<Unit>,
) : CourierApi {

    override suspend fun startShift(): Result<Unit> = apiClient.post("/v1/shifts/start", "{}").map { }

    override suspend fun endShift(): Result<Unit> = apiClient.post("/v1/shifts/end", "{}").map { }

    override suspend fun current(): Result<CourierCurrent> = apiClient.get("/v1/courier/current").mapCatching { body ->
        val dto = decode<CourierCurrentDto>(body)
        CourierCurrent(
            offer = dto.offer?.let(::offerOf),
            order = dto.order?.let(::orderOf),
            serverSkewMs = apiClient.serverSkewMs,
        )
    }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        payload: Map<String, Any>,
    ): Result<OrderCommandResult> {
        val body = buildJsonObject {
            put("action", action.wireValue)
            put("expected_version", expectedVersion)
            if (payload.isNotEmpty()) {
                put(
                    "payload",
                    buildJsonObject {
                        payload.forEach { (key, value) ->
                            when (value) {
                                is Long -> put(key, JsonPrimitive(value))
                                is Int -> put(key, JsonPrimitive(value.toLong()))
                                is String -> put(key, JsonPrimitive(value))
                                else -> throw IllegalArgumentException("payload $key: Long or String only")
                            }
                        }
                    },
                )
            }
        }
        return apiClient.post("/v1/orders/$orderId/commands", body.toString(), idempotencyKey = idempotencyKey)
            .mapCatching { decode<OrderCommandResultDto>(it).toDomain() }
    }

    override suspend fun createUploadSlot(orderId: String, contentType: String, sizeBytes: Long): Result<UploadSlot> {
        val body = networkJson.encodeToString(CourierUploadRequestDto.serializer(), CourierUploadRequestDto(contentType, sizeBytes))
        return apiClient.post("/v1/orders/$orderId/uploads", body).mapCatching {
            val dto = decode<CourierUploadSlotDto>(it)
            UploadSlot(orderId = dto.orderId, path = dto.path, uploadUrl = dto.uploadUrl, expiresAt = dto.expiresAt)
        }
    }

    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray): Result<Unit> =
        uploader(uploadUrl, contentType, bytes)

    private fun offerOf(dto: CourierOfferDto) = CourierOffer(
        orderId = dto.id,
        version = dto.version,
        expiresAtMs = epochMsOf(dto.offerExpiresAt),
        zoneName = dto.zoneName,
        addressStreet = dto.addressStreet,
        requestText = dto.requestText,
        purchasePlaceText = dto.purchasePlaceText,
        budgetPiastres = dto.budgetPiastres,
        deliveryFeePiastres = dto.deliveryFeePiastres,
        paymentMethod = PaymentMethod.fromWire(dto.paymentMethod) ?: throw ApiError.ServerInternal(),
        allowedActions = dto.allowedActions.mapNotNull(CourierAction::fromWire),
    )

    private fun orderOf(dto: CourierOrderDto): CourierOrder {
        val state = OrderState.fromWire(dto.state)
        return CourierOrder(
            id = dto.id,
            state = state,
            version = dto.version,
            customerName = dto.customerName,
            customerPhone = dto.customerPhone,
            zoneName = dto.zoneName,
            addressStreet = dto.addressStreet,
            addressLandmark = dto.addressLandmark,
            addressPoint = parsePoint(dto.addressPoint),
            requestText = dto.requestText,
            purchasePlaceText = dto.purchasePlaceText,
            purchasePoint = parsePoint(dto.purchasePoint),
            budgetPiastres = dto.budgetPiastres,
            deliveryFeePiastres = dto.deliveryFeePiastres,
            quotedPricePiastres = dto.quotedPricePiastres,
            approvedPricePiastres = dto.approvedPricePiastres,
            paymentMethod = PaymentMethod.fromWire(dto.paymentMethod) ?: throw ApiError.ServerInternal(),
            paymentState = PaymentState.fromWire(dto.paymentState) ?: throw ApiError.ServerInternal(),
            amountDuePiastres = dto.amountDuePiastres,
            collectedPiastres = dto.collectedPiastres,
            // An unknown state gets no buttons: the app never guesses what is allowed.
            allowedActions = if (state == OrderState.UPDATING) emptyList() else dto.allowedActions.mapNotNull(CourierAction::fromWire),
        )
    }

    private inline fun <reified T> decode(raw: String): T = try {
        networkJson.decodeFromString<T>(raw)
    } catch (_: Exception) {
        throw ApiError.ServerInternal()
    }

    private companion object {
        /** Postgres sends `2026-12-11T10:00:00.123+00:00`; a space instead of `T` is accepted too. */
        fun epochMsOf(text: String): Long = try {
            OffsetDateTime.parse(text.trim().replace(' ', 'T')).toInstant().toEpochMilli()
        } catch (_: Exception) {
            throw ApiError.ServerInternal()
        }
    }
}
