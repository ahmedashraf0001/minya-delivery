package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierApi
import com.minyadelivery.core.domain.courier.CourierCommandPayload
import com.minyadelivery.core.domain.courier.CourierCommandResult
import com.minyadelivery.core.domain.courier.CourierCurrent
import com.minyadelivery.core.domain.courier.CourierOffer
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.CourierShift
import java.time.Instant
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
private data class CourierOfferDto(
    val id: String,
    val version: Int,
    @SerialName("offer_expires_at") val offerExpiresAt: String? = null,
    @SerialName("zone_name") val zoneName: String,
    @SerialName("address_street") val addressStreet: String? = null,
    @SerialName("request_text") val requestText: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("purchase_lat") val purchaseLat: Double? = null,
    @SerialName("purchase_lng") val purchaseLng: Double? = null,
    @SerialName("trip_distance_m") val tripDistanceM: Int? = null,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("allowed_actions") val allowedActions: List<String> = emptyList(),
)

@Serializable
private data class CourierOrderDto(
    val id: String,
    @SerialName("city_id") val cityId: String,
    val state: String,
    val version: Int,
    @SerialName("customer_name") val customerName: String? = null,
    @SerialName("customer_phone") val customerPhone: String? = null,
    @SerialName("zone_name") val zoneName: String,
    @SerialName("address_street") val addressStreet: String,
    @SerialName("address_landmark") val addressLandmark: String? = null,
    @SerialName("address_lat") val addressLat: Double? = null,
    @SerialName("address_lng") val addressLng: Double? = null,
    @SerialName("request_text") val requestText: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("purchase_lat") val purchaseLat: Double? = null,
    @SerialName("purchase_lng") val purchaseLng: Double? = null,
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
private data class CourierShiftDto(
    val id: String,
    @SerialName("city_id") val cityId: String,
    @SerialName("started_at") val startedAt: String,
)

@Serializable
private data class CourierCurrentDto(
    val offer: CourierOfferDto? = null,
    val order: CourierOrderDto? = null,
    val shift: CourierShiftDto? = null,
)

@Serializable
private data class CourierUploadRequestDto(
    @SerialName("order_id") val orderId: String,
    val kind: String,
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

@Serializable
private data class CourierCommandResultDto(
    val id: String,
    val state: String,
    val version: Int,
)

/** The courier's side of the Worker (docs/COURIER_API.md). Photo bytes go through [photoUploader]. */
class MinyaCourierClient(
    private val apiClient: MinyaApiClient,
    private val photoUploader: OrderApi,
) : CourierApi {

    override suspend fun current(): Result<CourierCurrent> =
        apiClient.get("/v1/courier/current").mapCatching { raw ->
            val dto = decode<CourierCurrentDto>(raw)
            CourierCurrent(
                offer = dto.offer?.toDomain(),
                order = dto.order?.toDomain(),
                shift = dto.shift?.let { CourierShift(it.id, it.cityId, it.startedAt) },
            )
        }

    override suspend fun startShift(): Result<CourierShift> =
        apiClient.post("/v1/shifts/start", "{}").mapCatching { raw ->
            val dto = decode<CourierShiftDto>(raw)
            CourierShift(dto.id, dto.cityId, dto.startedAt)
        }

    override suspend fun endShift(): Result<Unit> =
        apiClient.post("/v1/shifts/end", "{}").map { }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        payload: CourierCommandPayload,
    ): Result<CourierCommandResult> {
        val body = buildJsonObject {
            put("action", action.wireValue)
            put("expected_version", expectedVersion)
            val fields = payloadFields(payload)
            if (fields.isNotEmpty()) put("payload", JsonObject(fields))
        }
        return apiClient.post(
            path = "/v1/orders/$orderId/commands",
            jsonBody = body.toString(),
            idempotencyKey = idempotencyKey,
        ).mapCatching { raw ->
            val dto = decode<CourierCommandResultDto>(raw)
            CourierCommandResult(dto.id, OrderState.fromWire(dto.state), dto.version)
        }
    }

    override suspend fun createUploadSlot(
        orderId: String,
        kind: CourierPhotoKind,
        contentType: String,
        sizeBytes: Long,
    ): Result<UploadSlot> {
        val body = networkJson.encodeToString(
            CourierUploadRequestDto.serializer(),
            CourierUploadRequestDto(orderId, kind.wireValue, contentType, sizeBytes),
        )
        return apiClient.post("/v1/courier/uploads", body).mapCatching { raw ->
            val dto = decode<CourierUploadSlotDto>(raw)
            UploadSlot(dto.orderId, dto.path, dto.uploadUrl, dto.expiresAt)
        }
    }

    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray): Result<Unit> =
        photoUploader.uploadPhotoBytes(uploadUrl, contentType, bytes)

    private inline fun <reified T> decode(raw: String): T = try {
        networkJson.decodeFromString<T>(raw)
    } catch (_: Exception) {
        throw ApiError.ServerInternal()
    }

    internal companion object {
        /** Money goes as JSON numbers, text as strings; absent fields are not sent at all. */
        fun payloadFields(payload: CourierCommandPayload): Map<String, JsonPrimitive> = buildMap {
            payload.reason?.trim()?.takeIf { it.isNotEmpty() }?.let { put("reason", JsonPrimitive(it)) }
            payload.quotedPricePiastres?.let { put("quoted_price_piastres", JsonPrimitive(it)) }
            payload.priceAttachmentPath?.let { put("price_attachment_path", JsonPrimitive(it)) }
            payload.receiptAttachmentPath?.let { put("receipt_attachment_path", JsonPrimitive(it)) }
            payload.collectedPiastres?.let { put("collected_piastres", JsonPrimitive(it)) }
        }

        fun parseInstantMs(value: String?): Long? =
            value?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
                ?: value?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant().toEpochMilli() }.getOrNull() }

        private fun point(lat: Double?, lng: Double?): GeoPoint? =
            if (lat != null && lng != null && lat in -90.0..90.0 && lng in -180.0..180.0) GeoPoint(lat, lng) else null

        private fun actions(wire: List<String>): List<CourierAction> = wire.mapNotNull(CourierAction::fromWire)

        private fun CourierOfferDto.toDomain() = CourierOffer(
            orderId = id,
            version = version,
            expiresAtMs = parseInstantMs(offerExpiresAt),
            zoneName = zoneName,
            addressStreet = addressStreet,
            requestText = requestText,
            purchasePlaceText = purchasePlaceText?.takeIf { it.isNotBlank() },
            purchasePoint = point(purchaseLat, purchaseLng),
            tripDistanceM = tripDistanceM,
            budgetPiastres = budgetPiastres,
            deliveryFeePiastres = deliveryFeePiastres,
            paymentMethod = PaymentMethod.fromWire(paymentMethod) ?: throw ApiError.ServerInternal(),
            allowedActions = actions(allowedActions),
        )

        private fun CourierOrderDto.toDomain(): CourierOrder {
            val orderState = OrderState.fromWire(state)
            return CourierOrder(
                id = id,
                cityId = cityId,
                state = orderState,
                version = version,
                customerName = customerName,
                customerPhone = customerPhone,
                zoneName = zoneName,
                addressStreet = addressStreet,
                addressLandmark = addressLandmark?.takeIf { it.isNotBlank() },
                addressPoint = point(addressLat, addressLng),
                requestText = requestText,
                purchasePlaceText = purchasePlaceText?.takeIf { it.isNotBlank() },
                purchasePoint = point(purchaseLat, purchaseLng),
                budgetPiastres = budgetPiastres,
                deliveryFeePiastres = deliveryFeePiastres,
                quotedPricePiastres = quotedPricePiastres,
                approvedPricePiastres = approvedPricePiastres,
                paymentMethod = PaymentMethod.fromWire(paymentMethod) ?: throw ApiError.ServerInternal(),
                paymentState = PaymentState.fromWire(paymentState) ?: throw ApiError.ServerInternal(),
                amountDuePiastres = amountDuePiastres,
                collectedPiastres = collectedPiastres,
                allowedActions = if (orderState == OrderState.UPDATING) emptyList() else actions(allowedActions),
            )
        }
    }
}
