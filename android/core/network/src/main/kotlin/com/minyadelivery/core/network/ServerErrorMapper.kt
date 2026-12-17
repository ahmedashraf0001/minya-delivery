package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import java.io.IOException
import java.net.SocketTimeoutException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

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
                code == "order_already_exists" -> ApiError.OrderAlreadyExists(resolvedCorrelationId)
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
                // The database did not answer in time: like a timeout, the press keeps its key and is sent again.
                code == "upstream_unavailable" -> ApiError.Timeout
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
