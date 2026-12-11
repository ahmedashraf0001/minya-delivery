package com.minyadelivery.core.domain

import kotlinx.coroutines.flow.StateFlow

enum class UserRole(val wireValue: String) {
    CUSTOMER("customer"),
    COURIER("courier"),
    ADMIN("admin"),
    PARTNER_MANAGER("partner_manager"),
    ;

    companion object {
        fun fromWire(value: String?): UserRole? =
            entries.firstOrNull { it.wireValue == value }
    }
}

data class UserProfile(
    val role: UserRole,
    val name: String,
    val cityId: String?,
)

data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtEpochSeconds: Long,
    val userId: String,
    val phone: String,
    val role: UserRole? = null,
)

sealed interface SessionState {
    data object SignedOut : SessionState
    data class SignedIn(val session: AuthSession) : SessionState
}

sealed class AuthError : Exception() {
    data object InvalidPhone : AuthError()
    data object InvalidOtp : AuthError()
    data object ExpiredOtp : AuthError()
    data class TooManyAttempts(val retryAfterSeconds: Int? = null) : AuthError()
    data object UserNotRegistered : AuthError()
    data object WrongAccountRole : AuthError()
    data object RefreshRejected : AuthError()
    data object Offline : AuthError()
    data object Timeout : AuthError()
    data object NotConfigured : AuthError()
    data class ServerError(val correlationId: String? = null) : AuthError()
}

sealed class ApiError : Exception() {
    data class InvalidPayload(
        val field: String,
        val detail: String? = null,
        val correlationId: String? = null,
    ) : ApiError()

    data class Unauthenticated(val correlationId: String? = null) : ApiError()
    data class TransitionNotAllowed(val correlationId: String? = null) : ApiError()
    data class NotFound(val correlationId: String? = null) : ApiError()
    data class MethodNotAllowed(val correlationId: String? = null) : ApiError()
    data class VersionConflict(val detail: String? = null, val correlationId: String? = null) : ApiError()
    data class IdempotencyMismatch(val correlationId: String? = null) : ApiError()
    data class OrderAlreadyExists(val correlationId: String? = null) : ApiError()
    data class PayloadTooLarge(val correlationId: String? = null) : ApiError()
    data class GuardFailed(val reason: String, val correlationId: String? = null) : ApiError()
    data class RateLimited(val retryAfterSeconds: Int?, val correlationId: String? = null) : ApiError()
    data class ServerInternal(val correlationId: String? = null) : ApiError()
    data object Offline : ApiError()
    data object Timeout : ApiError()
    data object NotConfigured : ApiError()
    data class Unexpected(
        val statusCode: Int,
        val code: String?,
        val correlationId: String? = null,
    ) : ApiError()
}

/** True when the server may have carried out the request although the app has no usable answer. */
val Throwable.leavesOutcomeUnknown: Boolean
    get() = when (this) {
        is ApiError.Offline, is ApiError.Timeout, is ApiError.ServerInternal -> true
        is ApiError.Unexpected -> statusCode >= 500
        is ApiError -> false
        else -> true
    }

fun interface Clock {
    fun nowEpochMs(): Long
}

object SystemClock : Clock {
    override fun nowEpochMs(): Long = System.currentTimeMillis()
}

interface AuthRepository {
    val sessionState: StateFlow<SessionState>
    val sessionNotice: StateFlow<AuthError?>
    fun consumeSessionNotice()
    suspend fun sendOtp(canonicalPhone: String): Result<Unit>
    suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession>
    suspend fun verifySessionRole()
    suspend fun signOut()
}
