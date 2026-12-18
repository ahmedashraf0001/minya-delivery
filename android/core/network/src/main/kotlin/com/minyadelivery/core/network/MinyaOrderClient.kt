package com.minyadelivery.core.network

import com.minyadelivery.core.domain.OrderRating
import com.minyadelivery.core.domain.PhotoSource
import com.minyadelivery.core.domain.ProfilePhoto
import com.minyadelivery.core.domain.AppNotification
import com.minyadelivery.core.domain.NotificationsPage
import com.minyadelivery.core.domain.RatingTag
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CreatedAddress
import com.minyadelivery.core.domain.CreatedOrder
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.DueFine
import com.minyadelivery.core.domain.FineStatus
import com.minyadelivery.core.domain.OrderFine
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderPhoto
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.UploadSlot
import java.io.IOException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

@Serializable
private data class RateOrderRequestDto(val stars: Int, val tags: List<String>)

@Serializable
private data class RatingDto(val stars: Int, val tags: List<String> = emptyList())

@Serializable
private data class RatingResponseDto(val rating: RatingDto? = null)

@Serializable
private data class NotificationDto(
    val id: String,
    @SerialName("order_id") val orderId: String? = null,
    val title: String,
    val body: String,
    @SerialName("created_at") val createdAt: String,
    val read: Boolean = false,
)

@Serializable
private data class NotificationsResponseDto(val unread: Int = 0, val items: List<NotificationDto> = emptyList())

private fun isoToEpochMs(iso: String): Long =
    runCatching { java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrDefault(0L)

@Serializable
private data class ServiceInfoDto(
    @SerialName("city_id") val cityId: String,
    @SerialName("city_name") val cityName: String,
    @SerialName("payment_methods") val paymentMethods: List<String>,
    @SerialName("max_budget_piastres") val maxBudgetPiastres: Long,
    @SerialName("courier_speed_kmh") val courierSpeedKmh: Double,
)

@Serializable
private data class ServiceCheckRequestDto(
    @SerialName("city_id") val cityId: String,
    val lat: Double,
    val lng: Double,
)

@Serializable
private data class ServiceCheckResponseDto(
    val inside: Boolean,
    @SerialName("zone_name") val zoneName: String? = null,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long? = null,
)

@Serializable
private data class PointDto(
    val lat: Double,
    val lng: Double,
)

@Serializable
private data class AddressItemDto(
    val id: String,
    val street: String,
    val landmark: String? = null,
    val point: PointDto,
    @SerialName("zone_name") val zoneName: String? = null,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long? = null,
)

@Serializable
private data class AddressesResponseDto(
    val addresses: List<AddressItemDto>,
)

@Serializable
private data class CreateAddressRequestDto(
    @SerialName("city_id") val cityId: String,
    val lng: Double,
    val lat: Double,
    val street: String,
    val landmark: String? = null,
)

@Serializable
private data class CreatedAddressDto(
    val id: String,
    @SerialName("city_id") val cityId: String,
    @SerialName("customer_id") val customerId: String,
    val street: String,
    val landmark: String? = null,
    @SerialName("created_at") val createdAt: String,
)

@Serializable
private data class CreateUploadRequestDto(
    @SerialName("idempotency_key") val idempotencyKey: String,
    @SerialName("content_type") val contentType: String,
    @SerialName("size_bytes") val sizeBytes: Long,
)

@Serializable
private data class UploadSlotDto(
    @SerialName("order_id") val orderId: String,
    val path: String,
    @SerialName("upload_url") val uploadUrl: String,
    @SerialName("expires_at") val expiresAt: String,
)

@Serializable
private data class CreateOrderRequestDto(
    @SerialName("city_id") val cityId: String,
    @SerialName("address_id") val addressId: String,
    @SerialName("request_text") val requestText: String,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("purchase_lng") val purchaseLng: Double? = null,
    @SerialName("purchase_lat") val purchaseLat: Double? = null,
    @SerialName("request_attachment_paths") val requestAttachmentPaths: List<String>? = null,
)

@Serializable
private data class CreatedOrderDto(
    val id: String,
    val state: String,
    val version: Int,
    @SerialName("zone_id") val zoneId: String,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("payment_state") val paymentState: String,
    @SerialName("event_id") val eventId: String,
)

@Serializable
private data class OrderPhotoDto(
    val url: String,
    @SerialName("expires_at") val expiresAt: String,
)

@Serializable
internal data class FineDto(
    @SerialName("amount_piastres") val amountPiastres: Long,
    val status: String,
)

/** A fine with a status this app does not know is left out rather than guessed. */
internal fun FineDto.toDomain(): OrderFine? = FineStatus.fromWire(status)?.let { OrderFine(amountPiastres, it) }

@Serializable
internal data class DueFineDto(
    @SerialName("order_id") val orderId: String,
    @SerialName("amount_piastres") val amountPiastres: Long,
    @SerialName("created_at") val createdAt: String,
)

@Serializable
internal data class DueFinesDto(val due: List<DueFineDto> = emptyList())

internal fun DueFinesDto.toDomain(): List<DueFine> = due.map { DueFine(it.orderId, it.amountPiastres, it.createdAt) }

@Serializable
private data class OrderSummaryDto(
    val id: String,
    @SerialName("city_id") val cityId: String,
    val state: String,
    val version: Int,
    @SerialName("address_id") val addressId: String,
    @SerialName("zone_name") val zoneName: String,
    @SerialName("address_street") val addressStreet: String,
    @SerialName("address_landmark") val addressLandmark: String? = null,
    @SerialName("request_text") val requestText: String,
    @SerialName("purchase_place_text") val purchasePlaceText: String? = null,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("quoted_price_piastres") val quotedPricePiastres: Long? = null,
    @SerialName("approved_price_piastres") val approvedPricePiastres: Long? = null,
    @SerialName("payment_method") val paymentMethod: String,
    @SerialName("payment_state") val paymentState: String,
    @SerialName("needs_clarification") val needsClarification: Boolean,
    val question: String? = null,
    val answer: String? = null,
    @SerialName("amount_due_piastres") val amountDuePiastres: Long? = null,
    @SerialName("collected_piastres") val collectedPiastres: Long? = null,
    @SerialName("courier_name") val courierName: String? = null,
    @SerialName("courier_phone") val courierPhone: String? = null,
    @SerialName("allowed_actions") val allowedActions: List<String>,
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
)

@Serializable
private data class OrderDetailDto(
    val id: String,
    @SerialName("city_id") val cityId: String,
    val state: String,
    val version: Int,
    @SerialName("address_id") val addressId: String,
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
    @SerialName("needs_clarification") val needsClarification: Boolean,
    val question: String? = null,
    val answer: String? = null,
    @SerialName("amount_due_piastres") val amountDuePiastres: Long? = null,
    @SerialName("collected_piastres") val collectedPiastres: Long? = null,
    @SerialName("courier_name") val courierName: String? = null,
    @SerialName("courier_phone") val courierPhone: String? = null,
    @SerialName("allowed_actions") val allowedActions: List<String>,
    val photos: List<OrderPhotoDto> = emptyList(),
    @SerialName("created_at") val createdAt: String,
    @SerialName("updated_at") val updatedAt: String,
    @SerialName("cancel_costs_fee") val cancelCostsFee: Boolean = false,
    val fine: FineDto? = null,
    val reason: String? = null,
)

@Serializable
private data class OrderCommandRequestDto(
    val action: String,
    @SerialName("expected_version") val expectedVersion: Int,
    val payload: Map<String, String>? = null,
)

@Serializable
internal data class OrderCommandResultDto(
    val id: String,
    val state: String,
    val version: Int,
    @SerialName("budget_piastres") val budgetPiastres: Long,
    @SerialName("delivery_fee_piastres") val deliveryFeePiastres: Long,
    @SerialName("quoted_price_piastres") val quotedPricePiastres: Long? = null,
    @SerialName("approved_price_piastres") val approvedPricePiastres: Long? = null,
    @SerialName("needs_clarification") val needsClarification: Boolean,
    @SerialName("amount_due_piastres") val amountDuePiastres: Long? = null,
    @SerialName("collected_piastres") val collectedPiastres: Long? = null,
    @SerialName("event_id") val eventId: String,
)

@Serializable
private data class MyPhotoDto(@SerialName("avatar_url") val avatarUrl: String? = null, val source: String = "none")

@Serializable
private data class AvatarUploadRequestDto(
    @SerialName("content_type") val contentType: String,
    @SerialName("size_bytes") val sizeBytes: Long,
)

@Serializable
private data class AvatarSlotDto(val path: String, @SerialName("upload_url") val uploadUrl: String)

@Serializable
private data class AvatarSetDto(val path: String)

@Serializable
private data class AvatarSetResultDto(@SerialName("avatar_url") val avatarUrl: String? = null)

class MinyaOrderClient(
    private val apiClient: MinyaApiClient,
    private val uploadHttpClient: OkHttpClient,
    private val logger: RequestLogger? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : OrderApi {

    override suspend fun rateOrder(orderId: String, rating: OrderRating): Result<Unit> =
        apiClient.post(
            "/v1/orders/$orderId/rating",
            networkJson.encodeToString(RateOrderRequestDto(rating.stars, rating.tags.map { it.wire })),
        ).map { }

    override suspend fun getRating(orderId: String): Result<OrderRating?> =
        apiClient.get("/v1/orders/$orderId/rating").mapCatching { body ->
            decodeOrFail<RatingResponseDto>(body).rating?.let { dto ->
                OrderRating(dto.stars, dto.tags.mapNotNull(RatingTag::fromWire).toSet())
            }
        }

    override suspend fun myFines(): Result<List<DueFine>> =
        apiClient.get("/v1/me/fines").mapCatching { body ->
            decodeOrFail<DueFinesDto>(body).toDomain()
        }

    override suspend fun deleteAccount(): Result<Unit> = apiClient.delete("/v1/me").map { }

    override suspend fun myPhoto(): Result<ProfilePhoto> = apiClient.get("/v1/me/avatar").mapCatching { body ->
        val dto = decodeOrFail<MyPhotoDto>(body)
        val source = when (dto.source) {
            "uploaded" -> PhotoSource.UPLOADED
            "google" -> PhotoSource.GOOGLE
            else -> PhotoSource.NONE
        }
        ProfilePhoto(dto.avatarUrl, if (dto.avatarUrl == null) PhotoSource.NONE else source)
    }

    override suspend fun setMyPhoto(jpeg: ByteArray): Result<ProfilePhoto> = runCatching {
        val slotBody = networkJson.encodeToString(AvatarUploadRequestDto("image/jpeg", jpeg.size.toLong()))
        val slot = decodeOrFail<AvatarSlotDto>(apiClient.post("/v1/me/avatar/upload", slotBody).getOrThrow())
        uploadPhotoBytes(slot.uploadUrl, "image/jpeg", jpeg).getOrThrow()
        val set = apiClient.put("/v1/me/avatar", networkJson.encodeToString(AvatarSetDto(slot.path))).getOrThrow()
        ProfilePhoto(decodeOrFail<AvatarSetResultDto>(set).avatarUrl, PhotoSource.UPLOADED)
    }

    override suspend fun removeMyPhoto(): Result<Unit> =
        // Spelled out: networkJson leaves nulls out, and the server needs to read "path": null.
        apiClient.put("/v1/me/avatar", """{"path":null}""").map { }

    override suspend fun downloadImage(url: String): Result<ByteArray> = downloadSmallImage(uploadHttpClient, url)

    override suspend fun listNotifications(): Result<NotificationsPage> =
        apiClient.get("/v1/notifications").mapCatching { body ->
            val dto = decodeOrFail<NotificationsResponseDto>(body)
            NotificationsPage(
                unread = dto.unread,
                items = dto.items.map { AppNotification(it.id, it.orderId, it.title, it.body, isoToEpochMs(it.createdAt), it.read) },
            )
        }

    override suspend fun readNotifications(): Result<Unit> = apiClient.post("/v1/notifications/read", "{}").map { }

    override suspend fun getService(): Result<ServiceInfo> =
        apiClient.get("/v1/service").mapCatching { body ->
            val dto = decodeOrFail<ServiceInfoDto>(body)
            ServiceInfo(
                cityId = dto.cityId,
                cityName = dto.cityName,
                paymentMethods = dto.paymentMethods.mapNotNull(PaymentMethod::fromWire),
                maxBudgetPiastres = dto.maxBudgetPiastres,
                courierSpeedKmh = dto.courierSpeedKmh,
            )
        }

    override suspend fun checkServiceArea(cityId: String, point: GeoPoint): Result<ServiceAreaCheck> {
        val body = networkJson.encodeToString(
            ServiceCheckRequestDto(cityId = cityId, lat = point.lat, lng = point.lng),
        )
        return apiClient.post("/v1/service/check", body).mapCatching { resp ->
            val dto = decodeOrFail<ServiceCheckResponseDto>(resp)
            if (dto.inside && dto.zoneName != null && dto.deliveryFeePiastres != null) {
                ServiceAreaCheck.Inside(
                    zoneName = dto.zoneName,
                    deliveryFeePiastres = dto.deliveryFeePiastres,
                )
            } else {
                ServiceAreaCheck.Outside
            }
        }
    }

    override suspend fun listAddresses(): Result<List<CustomerAddress>> =
        apiClient.get("/v1/addresses").mapCatching { resp ->
            val dto = decodeOrFail<AddressesResponseDto>(resp)
            dto.addresses.map { item ->
                CustomerAddress(
                    id = item.id,
                    street = item.street,
                    landmark = item.landmark?.takeIf { it.isNotBlank() },
                    point = GeoPoint(lat = item.point.lat, lng = item.point.lng),
                    zoneName = item.zoneName?.takeIf { it.isNotBlank() },
                    deliveryFeePiastres = item.deliveryFeePiastres,
                )
            }
        }

    override suspend fun createAddress(request: CreateAddressRequest): Result<CreatedAddress> {
        val cleanLandmark = request.landmark?.trim()?.takeIf { it.isNotEmpty() }
        val payload = CreateAddressRequestDto(
            cityId = request.cityId,
            lng = request.point.lng,
            lat = request.point.lat,
            street = request.street.trim(),
            landmark = cleanLandmark,
        )
        val body = networkJson.encodeToString(payload)
        return apiClient.post("/v1/addresses", body).mapCatching { resp ->
            val dto = decodeOrFail<CreatedAddressDto>(resp)
            CreatedAddress(
                id = dto.id,
                cityId = dto.cityId,
                customerId = dto.customerId,
                street = dto.street,
                landmark = dto.landmark,
                createdAt = dto.createdAt,
            )
        }
    }

    override suspend fun createUploadSlot(
        idempotencyKey: String,
        contentType: String,
        sizeBytes: Long,
    ): Result<UploadSlot> {
        val body = networkJson.encodeToString(
            CreateUploadRequestDto(
                idempotencyKey = idempotencyKey,
                contentType = contentType,
                sizeBytes = sizeBytes,
            ),
        )
        return apiClient.post("/v1/uploads", body).mapCatching { resp ->
            val dto = decodeOrFail<UploadSlotDto>(resp)
            UploadSlot(
                orderId = dto.orderId,
                path = dto.path,
                uploadUrl = dto.uploadUrl,
                expiresAt = dto.expiresAt,
            )
        }
    }

    override suspend fun uploadPhotoBytes(
        uploadUrl: String,
        contentType: String,
        bytes: ByteArray,
        onProgress: (Float) -> Unit,
    ): Result<Unit> = withContext(ioDispatcher) {
        val mediaType = contentType.toMediaType()
        val requestBody = ProgressByteArrayBody(
            bytes = bytes,
            mediaType = mediaType,
            onProgress = onProgress,
        )
        val request = Request.Builder()
            .url(uploadUrl)
            .header("Content-Type", contentType)
            .put(requestBody)
            .build()
        try {
            uploadHttpClient.newCall(request).execute().use { response ->
                logger?.log("PUT upload status=${response.code}")
                if (response.isSuccessful) {
                    onProgress(1f)
                    Result.success(Unit)
                } else {
                    Result.failure(
                        ServerErrorMapper.mapHttpError(
                            statusCode = response.code,
                            rawBody = response.body.string(),
                            correlationId = null,
                            retryAfterHeader = response.header("Retry-After"),
                        ),
                    )
                }
            }
        } catch (ioe: IOException) {
            logger?.log("PUT upload transport_error")
            Result.failure(ServerErrorMapper.mapTransportError(ioe))
        }
    }

    override suspend fun createOrder(
        idempotencyKey: String,
        request: CreateOrderRequest,
    ): Result<CreatedOrder> {
        val cleanPlace = request.purchasePlaceText?.trim()?.takeIf { it.isNotEmpty() }
        val cleanAttachments = request.attachmentPaths.takeIf { it.isNotEmpty() }
        val payload = CreateOrderRequestDto(
            cityId = request.cityId,
            addressId = request.addressId,
            requestText = request.requestText.trim(),
            budgetPiastres = request.budgetPiastres,
            paymentMethod = request.paymentMethod.wireValue,
            purchasePlaceText = cleanPlace,
            purchaseLng = request.purchasePoint?.lng,
            purchaseLat = request.purchasePoint?.lat,
            requestAttachmentPaths = cleanAttachments,
        )
        val body = networkJson.encodeToString(payload)
        return apiClient.post(
            path = "/v1/orders",
            jsonBody = body,
            idempotencyKey = idempotencyKey,
        ).mapCatching { resp ->
            val dto = decodeOrFail<CreatedOrderDto>(resp)
            val state = OrderState.fromWire(dto.state)
            CreatedOrder(
                id = dto.id,
                state = state,
                version = dto.version,
                zoneId = dto.zoneId,
                budgetPiastres = dto.budgetPiastres,
                deliveryFeePiastres = dto.deliveryFeePiastres,
                paymentMethod = requirePaymentMethod(dto.paymentMethod),
                paymentState = requirePaymentState(dto.paymentState),
                eventId = dto.eventId,
            )
        }
    }

    override suspend fun listOrders(): Result<List<OrderSummary>> =
        apiClient.get("/v1/orders").mapCatching { resp ->
            val items = decodeOrFail<List<OrderSummaryDto>>(resp)
            items.map { dto ->
                val state = OrderState.fromWire(dto.state)
                OrderSummary(
                    id = dto.id,
                    cityId = dto.cityId,
                    state = state,
                    version = dto.version,
                    addressId = dto.addressId,
                    zoneName = dto.zoneName,
                    addressStreet = dto.addressStreet,
                    addressLandmark = dto.addressLandmark,
                    requestText = dto.requestText,
                    purchasePlaceText = dto.purchasePlaceText,
                    budgetPiastres = dto.budgetPiastres,
                    deliveryFeePiastres = dto.deliveryFeePiastres,
                    quotedPricePiastres = dto.quotedPricePiastres,
                    approvedPricePiastres = dto.approvedPricePiastres,
                    paymentMethod = requirePaymentMethod(dto.paymentMethod),
                    paymentState = requirePaymentState(dto.paymentState),
                    needsClarification = dto.needsClarification,
                    question = dto.question,
                    answer = dto.answer,
                    amountDuePiastres = dto.amountDuePiastres,
                    collectedPiastres = dto.collectedPiastres,
                    courierName = dto.courierName,
                    courierPhone = dto.courierPhone,
                    allowedActions = knownActions(state, dto.allowedActions),
                    createdAt = dto.createdAt,
                    updatedAt = dto.updatedAt,
                )
            }
        }

    override suspend fun getOrder(orderId: String): Result<OrderDetail> =
        apiClient.get("/v1/orders/$orderId").mapCatching { resp ->
            val dto = decodeOrFail<OrderDetailDto>(resp)
            val state = OrderState.fromWire(dto.state)
            OrderDetail(
                id = dto.id,
                cityId = dto.cityId,
                state = state,
                version = dto.version,
                addressId = dto.addressId,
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
                paymentMethod = requirePaymentMethod(dto.paymentMethod),
                paymentState = requirePaymentState(dto.paymentState),
                needsClarification = dto.needsClarification,
                question = dto.question,
                answer = dto.answer,
                amountDuePiastres = dto.amountDuePiastres,
                collectedPiastres = dto.collectedPiastres,
                courierName = dto.courierName,
                courierPhone = dto.courierPhone,
                allowedActions = knownActions(state, dto.allowedActions),
                photos = dto.photos.map { OrderPhoto(url = it.url, expiresAt = it.expiresAt) },
                createdAt = dto.createdAt,
                updatedAt = dto.updatedAt,
                cancelCostsFee = dto.cancelCostsFee,
                fine = dto.fine?.toDomain(),
                reason = dto.reason?.takeIf { it.isNotBlank() },
            )
        }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: OrderAction,
        expectedVersion: Int,
        payload: Map<String, String>,
    ): Result<OrderCommandResult> {
        val dto = OrderCommandRequestDto(
            action = action.wireValue,
            expectedVersion = expectedVersion,
            payload = payload.takeIf { it.isNotEmpty() },
        )
        val body = networkJson.encodeToString(dto)
        return apiClient.post(
            path = "/v1/orders/$orderId/commands",
            jsonBody = body,
            idempotencyKey = idempotencyKey,
        ).mapCatching { resp ->
            decodeOrFail<OrderCommandResultDto>(resp).toDomain()
        }
    }

    private inline fun <reified T> decodeOrFail(raw: String): T = try {
        networkJson.decodeFromString<T>(raw)
    } catch (_: Exception) {
        throw ApiError.ServerInternal()
    }

    private fun requirePaymentMethod(wire: String): PaymentMethod =
        PaymentMethod.fromWire(wire) ?: throw ApiError.ServerInternal()

    private fun requirePaymentState(wire: String): PaymentState =
        PaymentState.fromWire(wire) ?: throw ApiError.ServerInternal()

    private fun knownActions(state: OrderState, wire: List<String>): List<OrderAction> =
        if (state == OrderState.UPDATING) emptyList() else wire.mapNotNull(OrderAction::fromWire)

}

private class ProgressByteArrayBody(
    private val bytes: ByteArray,
    private val mediaType: MediaType,
    private val onProgress: (Float) -> Unit,
) : RequestBody() {
    override fun contentType(): MediaType = mediaType
    override fun contentLength(): Long = bytes.size.toLong()

    override fun writeTo(sink: BufferedSink) {
        val total = bytes.size
        if (total == 0) {
            onProgress(1f)
            return
        }
        val chunkSize = 16 * 1024
        var offset = 0
        while (offset < total) {
            val count = minOf(chunkSize, total - offset)
            sink.write(bytes, offset, count)
            offset += count
            onProgress((offset.toFloat() / total.toFloat()).coerceIn(0f, 1f))
        }
    }
}

/** `{lat, lng}` or GeoJSON `{coordinates: [lng, lat]}`. */
internal fun parsePoint(element: JsonElement?): GeoPoint? {
    val obj = element as? JsonObject ?: return null
    val lat = obj["lat"]?.jsonPrimitive?.doubleOrNull
    val lng = obj["lng"]?.jsonPrimitive?.doubleOrNull
    if (lat != null && lng != null) {
        return GeoPoint(lat = lat, lng = lng)
    }
    val coords = obj["coordinates"] as? JsonArray
    if (coords != null && coords.size >= 2) {
        val cLng = coords[0].jsonPrimitive.doubleOrNull
        val cLat = coords[1].jsonPrimitive.doubleOrNull
        if (cLat != null && cLng != null) {
            return GeoPoint(lat = cLat, lng = cLng)
        }
    }
    return null
}

internal fun OrderCommandResultDto.toDomain() = OrderCommandResult(
    id = id,
    state = OrderState.fromWire(state),
    version = version,
    budgetPiastres = budgetPiastres,
    deliveryFeePiastres = deliveryFeePiastres,
    quotedPricePiastres = quotedPricePiastres,
    approvedPricePiastres = approvedPricePiastres,
    needsClarification = needsClarification,
    amountDuePiastres = amountDuePiastres,
    collectedPiastres = collectedPiastres,
    eventId = eventId,
)
