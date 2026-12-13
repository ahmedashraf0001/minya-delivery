package com.minyadelivery.core.data

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.Clock
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.SystemClock
import com.minyadelivery.core.domain.UserLocalData
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.network.AccessTokenProvider
import com.minyadelivery.core.network.ProfileFetcher
import com.minyadelivery.core.network.SupabaseAuthClient
import com.minyadelivery.core.network.TokenResult
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

interface SessionStorage {
    fun load(): AuthSession?
    fun save(session: AuthSession)
    fun clear()
}

class SessionManager(
    private val storage: SessionStorage,
    private val authClient: SupabaseAuthClient,
    private val profileFetcher: ProfileFetcher,
    private val expectedRole: UserRole,
    private val createUserOnOtp: Boolean = (expectedRole == UserRole.CUSTOMER),
    private val clock: Clock = SystemClock,
    private val refreshSkewSeconds: Long = 60L,
    private val userLocalData: UserLocalData = UserLocalData { },
) : AuthRepository, AccessTokenProvider {

    private class RefreshFlight(
        val generation: Long,
        val deferred: CompletableDeferred<TokenResult>,
    )

    private val stateMutex = Mutex()
    private var generation: Long = 0L
    private var inFlightRefresh: RefreshFlight? = null

    private val _sessionNotice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _sessionNotice.asStateFlow()

    private val _sessionState: MutableStateFlow<SessionState> = MutableStateFlow(loadInitialState())
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()

    private fun loadInitialState(): SessionState {
        val loaded = runCatching { storage.load() }.getOrNull()
        if (loaded == null) {
            // The app may have been killed between ending a session and clearing that user's data.
            clearUserData()
            return SessionState.SignedOut
        }
        if (loaded.role != null && loaded.role != expectedRole) {
            clearUserData()
            _sessionNotice.value = AuthError.WrongAccountRole
            return SessionState.SignedOut
        }
        return SessionState.SignedIn(loaded)
    }

    /** The only place a session's traces leave the phone: always before [SessionState.SignedOut] is visible. */
    private fun clearUserData() {
        runCatching { storage.clear() }
        runCatching { userLocalData.clearAll() }
    }

    override fun consumeSessionNotice() {
        _sessionNotice.value = null
    }

    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> =
        authClient.sendOtp(canonicalPhone, createUser = createUserOnOtp)

    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> {
        val rawSession = authClient.verifyOtp(canonicalPhone, code).getOrElse { return Result.failure(it) }
        return completeSignIn(rawSession)
    }

    override suspend fun signInWithGoogle(idToken: String, rawNonce: String?): Result<AuthSession> {
        val rawSession = authClient.signInWithIdToken(idToken, rawNonce).getOrElse { return Result.failure(it) }
        return completeSignIn(rawSession)
    }

    override suspend fun refreshConfirmedPhone(): Result<String?> {
        val currentUserId = (_sessionState.value as? SessionState.SignedIn)?.session?.userId
            ?: return Result.success(null)
        val token = when (val tokRes = currentAccessToken()) {
            is TokenResult.Token -> tokRes.accessToken
            TokenResult.SignedOut -> return Result.success(null)
            is TokenResult.Failure -> return Result.failure(tokRes.error)
        }
        val profile = profileFetcher.fetchMe(token).getOrElse { return Result.failure(it) }
        val phone = profile.phone ?: return Result.success(null)
        stateMutex.withLock {
            val current = (_sessionState.value as? SessionState.SignedIn)?.session
            if (current?.userId == currentUserId && current.phone != phone) {
                val updated = current.copy(phone = phone)
                runCatching { storage.save(updated) }
                _sessionState.value = SessionState.SignedIn(updated)
            }
        }
        return Result.success(phone)
    }

    /** After the sign-in itself: the role must match this app, then the session is kept. */
    private suspend fun completeSignIn(rawSession: AuthSession): Result<AuthSession> {
        val meResult = profileFetcher.fetchMe(rawSession.accessToken)
        val resolved = meResult.fold(
            onSuccess = { profile ->
                if (profile.role != expectedRole) {
                    runCatching { authClient.signOut(rawSession.accessToken) }
                    return Result.failure(AuthError.WrongAccountRole)
                }
                rawSession.copy(role = profile.role, phone = profile.phone ?: rawSession.phone)
            },
            onFailure = { err ->
                if (isTransientMeFailure(err)) {
                    // B2: OTP succeeded but /v1/me could not be reached (offline, timeout, 5xx, 429).
                    // Keep the verified session as "role not checked yet" (role = null) so no new SMS is needed.
                    rawSession.copy(role = null)
                } else {
                    runCatching { authClient.signOut(rawSession.accessToken) }
                    return Result.failure(mapApiErrorToAuthError(err))
                }
            },
        )

        stateMutex.withLock {
            generation += 1L
            inFlightRefresh?.deferred?.complete(TokenResult.Token(resolved.accessToken))
            inFlightRefresh = null
            if ((_sessionState.value as? SessionState.SignedIn)?.session?.userId != resolved.userId) {
                clearUserData()
            }
            runCatching { storage.save(resolved) }
            _sessionNotice.value = null
            _sessionState.value = SessionState.SignedIn(resolved)
        }
        return Result.success(resolved)
    }

    override suspend fun verifySessionRole() {
        val (initial, snapGen) = stateMutex.withLock {
            val current = (_sessionState.value as? SessionState.SignedIn)?.session ?: return
            current to generation
        }

        val nowSeconds = clock.nowEpochMs() / 1000L
        var refreshed = initial.expiresAtEpochSeconds <= nowSeconds + refreshSkewSeconds

        val token = when (val tokRes = currentAccessToken()) {
            is TokenResult.Token -> tokRes.accessToken
            TokenResult.SignedOut -> return
            is TokenResult.Failure -> return
        }
        if (stateMutex.withLock { generation != snapGen }) return

        var meResult = profileFetcher.fetchMe(token)
        if (!refreshed && meResult.isFailure && meResult.exceptionOrNull() is ApiError.Unauthenticated) {
            if (stateMutex.withLock { generation != snapGen }) return
            when (val refreshRes = refreshAccessToken(token)) {
                is TokenResult.Token -> {
                    refreshed = true
                    if (stateMutex.withLock { generation != snapGen }) return
                    meResult = profileFetcher.fetchMe(refreshRes.accessToken)
                }
                TokenResult.SignedOut -> return
                is TokenResult.Failure -> return
            }
        }

        meResult.fold(
            onSuccess = { profile ->
                if (profile.role != expectedRole) {
                    signOutInternal(notice = AuthError.WrongAccountRole, expectedGeneration = snapGen)
                } else {
                    stateMutex.withLock {
                        if (generation != snapGen) return@withLock
                        val current = (_sessionState.value as? SessionState.SignedIn)?.session
                            ?: return@withLock
                        val syncedPhone = profile.phone ?: current.phone
                        if (current.role != profile.role || current.phone != syncedPhone) {
                            val updated = current.copy(role = profile.role, phone = syncedPhone)
                            runCatching { storage.save(updated) }
                            _sessionState.value = SessionState.SignedIn(updated)
                        }
                    }
                }
            },
            onFailure = { err ->
                if (err is ApiError.Unauthenticated && !refreshed) {
                    signOutInternal(notice = null, expectedGeneration = snapGen)
                }
                // Offline / timeout / 5xx / 429, or 401 straight after a successful token refresh
                // (counts as server error per B3): keep session without signing out.
            },
        )
    }

    override suspend fun signOut() {
        signOutInternal(notice = null)
    }

    private suspend fun signOutInternal(
        notice: AuthError?,
        expectedGeneration: Long? = null,
    ) {
        val tokenToRevoke = stateMutex.withLock {
            if (expectedGeneration != null && generation != expectedGeneration) {
                return
            }
            generation += 1L
            val existingFlight = inFlightRefresh
            inFlightRefresh = null
            existingFlight?.deferred?.complete(TokenResult.SignedOut)

            val current = (_sessionState.value as? SessionState.SignedIn)?.session
            clearUserData()
            if (notice != null) {
                _sessionNotice.value = notice
            }
            _sessionState.value = SessionState.SignedOut
            current?.accessToken
        }
        if (!tokenToRevoke.isNullOrBlank()) {
            runCatching { authClient.signOut(tokenToRevoke) }
        }
    }

    override suspend fun currentAccessToken(): TokenResult {
        val current = (_sessionState.value as? SessionState.SignedIn)?.session
            ?: return TokenResult.SignedOut
        val nowSeconds = clock.nowEpochMs() / 1000L
        if (current.expiresAtEpochSeconds > nowSeconds + refreshSkewSeconds) {
            return TokenResult.Token(current.accessToken)
        }
        return refreshAccessToken(current.accessToken)
    }

    override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult {
        var existingWait: CompletableDeferred<TokenResult>? = null
        var ownFlight: RefreshFlight? = null
        var snapCurrent: AuthSession? = null
        var snapGeneration = 0L

        stateMutex.withLock {
            val current = (_sessionState.value as? SessionState.SignedIn)?.session
                ?: return TokenResult.SignedOut
            val nowSeconds = clock.nowEpochMs() / 1000L

            // Another caller already refreshed while we waited.
            if (current.accessToken != failedAccessToken &&
                current.expiresAtEpochSeconds > nowSeconds + refreshSkewSeconds
            ) {
                return TokenResult.Token(current.accessToken)
            }

            val active = inFlightRefresh
            if (active != null && active.generation == generation) {
                existingWait = active.deferred
            } else {
                val flight = RefreshFlight(generation = generation, deferred = CompletableDeferred())
                inFlightRefresh = flight
                ownFlight = flight
                snapCurrent = current
                snapGeneration = generation
            }
        }

        existingWait?.let { return it.await() }

        val flight = ownFlight!!
        val currentBeforeRefresh = snapCurrent!!
        val refreshed = try {
            authClient.refreshSession(currentBeforeRefresh.refreshToken)
        } catch (e: Throwable) {
            withContext(NonCancellable) {
                stateMutex.withLock {
                    if (inFlightRefresh === flight) inFlightRefresh = null
                }
                flight.deferred.complete(TokenResult.Failure(ApiError.Offline))
            }
            throw e
        }

        return withContext(NonCancellable) {
            val outcome: TokenResult = stateMutex.withLock {
                if (inFlightRefresh === flight) {
                    inFlightRefresh = null
                }

                // Sign-out (or a new login) happened while refresh was running: stay signed out / do not overwrite.
                if (generation != snapGeneration) {
                    return@withLock when (val state = _sessionState.value) {
                        is SessionState.SignedIn -> TokenResult.Token(state.session.accessToken)
                        SessionState.SignedOut -> TokenResult.SignedOut
                    }
                }

                refreshed.fold(
                    onSuccess = { newSession ->
                        val resolved = newSession.copy(
                            phone = newSession.phone.ifBlank { currentBeforeRefresh.phone },
                            userId = newSession.userId.ifBlank { currentBeforeRefresh.userId },
                            role = currentBeforeRefresh.role,
                        )
                        runCatching { storage.save(resolved) }
                        _sessionState.value = SessionState.SignedIn(resolved)
                        TokenResult.Token(resolved.accessToken)
                    },
                    onFailure = { err ->
                        if (err is AuthError.RefreshRejected) {
                            generation += 1L
                            clearUserData()
                            _sessionState.value = SessionState.SignedOut
                            TokenResult.SignedOut
                        } else {
                            // Network, timeout, 5xx, 429: keep session and stored tokens.
                            TokenResult.Failure(mapRefreshFailureToApiError(err))
                        }
                    },
                )
            }
            flight.deferred.complete(outcome)
            outcome
        }
    }

    private fun mapRefreshFailureToApiError(err: Throwable): ApiError = when (err) {
        is AuthError.Timeout -> ApiError.Timeout
        is AuthError.Offline -> ApiError.Offline
        is AuthError.TooManyAttempts -> ApiError.RateLimited(retryAfterSeconds = err.retryAfterSeconds)
        is AuthError.ServerError -> ApiError.ServerInternal(correlationId = err.correlationId)
        is AuthError.NotConfigured -> ApiError.NotConfigured
        else -> ApiError.ServerInternal()
    }

    private fun isTransientMeFailure(err: Throwable): Boolean = when (err) {
        is ApiError.Offline,
        is ApiError.Timeout,
        is ApiError.ServerInternal,
        is ApiError.RateLimited,
        -> true
        else -> false
    }

    private fun mapApiErrorToAuthError(err: Throwable): AuthError = when (err) {
        is ApiError.Offline -> AuthError.Offline
        is ApiError.Timeout -> AuthError.Timeout
        is ApiError.RateLimited -> AuthError.TooManyAttempts(err.retryAfterSeconds)
        is ApiError.NotConfigured -> AuthError.NotConfigured
        is ApiError.ServerInternal -> AuthError.ServerError(err.correlationId)
        else -> AuthError.ServerError()
    }
}
