package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.UserRole
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.SocketEffect
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ApiClientAndErrorMappingTest {

    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun config(): ApiConfig = ApiConfig(
        apiBaseUrl = server.url("/").toString().trimEnd('/'),
        supabaseUrl = server.url("/").toString().trimEnd('/'),
        supabasePublishableKey = "sb_publishable_test_key",
    )

    @Test
    fun attachesBearerCorrelationAndCallerIdempotencyHeadersWithoutLoggingSecrets() = runTest {
        server.enqueue(
            MockResponse.Builder()
                .code(201)
                .addHeader("X-Correlation-Id", "corr-12345678")
                .body("""{"id":"order-1"}""")
                .build(),
        )
        val logged = mutableListOf<String>()
        val secretToken = "eyJhbGciOiJIUzI1NiJ9.super-secret-jwt-payload.sig"
        val client = MinyaApiClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token(secretToken)
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
            logger = RequestLogger { logged.add(it) },
        )

        val result = client.post(
            path = "/v1/orders",
            jsonBody = """{"phone":"+201012345678","otp":"482915"}""",
            idempotencyKey = "550e8400-e29b-41d4-a716-446655440000",
        )

        assertTrue(result.isSuccess)
        val recorded = server.takeRequest()
        assertEquals("Bearer $secretToken", recorded.headers["Authorization"])
        assertEquals("550e8400-e29b-41d4-a716-446655440000", recorded.headers["Idempotency-Key"])
        val corrId = recorded.headers["X-Correlation-Id"]
        assertNotNull(corrId)
        assertTrue(Regex("^[A-Za-z0-9._-]{8,64}$").matches(corrId!!))

        val combinedLogs = logged.joinToString("\n")
        assertFalse("Token must never be logged", combinedLogs.contains(secretToken))
        assertFalse("Phone must never be logged", combinedLogs.contains("+201012345678"))
        assertFalse("OTP must never be logged", combinedLogs.contains("482915"))
    }

    @Test
    fun omitsIdempotencyKeyWhenCallerDoesNotSupplyOne() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"items":[]}""").build())
        val client = MinyaApiClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.SignedOut
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult = TokenResult.SignedOut
            },
        )

        val res = client.get("/v1/orders")
        assertTrue(res.isSuccess)
        val recorded = server.takeRequest()
        assertNull(recorded.headers["Idempotency-Key"])
        assertNull(recorded.headers["Authorization"])
    }

    @Test
    fun retriesOnceAfter401WithRefreshedToken() = runTest {
        server.enqueue(
            MockResponse.Builder()
                .code(401)
                .body("""{"error":{"code":"unauthenticated","detail":null}}""")
                .build(),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"ok":true}""")
                .build(),
        )
        var refreshCalls = 0
        val client = MinyaApiClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("old-token")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult {
                    refreshCalls += 1
                    assertEquals("old-token", failedAccessToken)
                    return TokenResult.Token("fresh-token")
                }
            },
        )

        val res = client.get("/v1/orders")
        assertTrue(res.isSuccess)
        assertEquals(1, refreshCalls)
        assertEquals("Bearer old-token", server.takeRequest().headers["Authorization"])
        assertEquals("Bearer fresh-token", server.takeRequest().headers["Authorization"])
    }

    @Test
    fun a1PropagatesTransientRefreshFailureAsOfflineOrServerError() = runTest {
        server.enqueue(
            MockResponse.Builder()
                .code(401)
                .body("""{"error":{"code":"unauthenticated","detail":null}}""")
                .build(),
        )
        val client = MinyaApiClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): TokenResult = TokenResult.Token("old-token")
                override suspend fun refreshAccessToken(failedAccessToken: String): TokenResult =
                    TokenResult.Failure(ApiError.Offline)
            },
        )

        val res = client.get("/v1/orders")
        assertTrue(res.isFailure)
        assertEquals(ApiError.Offline, res.exceptionOrNull())
    }

    @Test
    fun mapsAllServerErrorCodesToTypedApiErrors() {
        assertEquals(
            ApiError.InvalidPayload("idempotency_key", null, "c-1"),
            ServerErrorMapper.mapHttpError(
                400,
                """{"error":{"code":"invalid_payload:idempotency_key","detail":null}}""",
                "c-1",
                null,
            ),
        )
        assertEquals(
            ApiError.Unauthenticated("c-2"),
            ServerErrorMapper.mapHttpError(
                401,
                """{"error":{"code":"unauthenticated","detail":null}}""",
                "c-2",
                null,
            ),
        )
        assertEquals(
            ApiError.TransitionNotAllowed("c-3"),
            ServerErrorMapper.mapHttpError(
                403,
                """{"error":{"code":"transition_not_allowed","detail":null}}""",
                "c-3",
                null,
            ),
        )
        assertEquals(
            ApiError.NotFound("c-4"),
            ServerErrorMapper.mapHttpError(
                404,
                """{"error":{"code":"not_found","detail":null}}""",
                "c-4",
                null,
            ),
        )
        assertEquals(
            ApiError.MethodNotAllowed("c-5"),
            ServerErrorMapper.mapHttpError(
                405,
                """{"error":{"code":"method_not_allowed","detail":null}}""",
                "c-5",
                null,
            ),
        )
        assertEquals(
            ApiError.VersionConflict("""{"expected":2}""", "c-6"),
            ServerErrorMapper.mapHttpError(
                409,
                """{"error":{"code":"version_conflict","detail":{"expected":2}}}""",
                "c-6",
                null,
            ),
        )
        assertEquals(
            ApiError.IdempotencyMismatch("c-7"),
            ServerErrorMapper.mapHttpError(
                409,
                """{"error":{"code":"idempotency_mismatch","detail":null}}""",
                "c-7",
                null,
            ),
        )
        assertEquals(
            ApiError.PayloadTooLarge("c-8"),
            ServerErrorMapper.mapHttpError(
                413,
                """{"error":{"code":"payload_too_large","detail":null}}""",
                "c-8",
                null,
            ),
        )
        assertEquals(
            ApiError.GuardFailed("shift_required", "c-9"),
            ServerErrorMapper.mapHttpError(
                422,
                """{"error":{"code":"guard_failed:shift_required","detail":null}}""",
                "c-9",
                null,
            ),
        )
        assertEquals(
            ApiError.RateLimited(45, "c-10"),
            ServerErrorMapper.mapHttpError(
                429,
                """{"error":{"code":"rate_limited","detail":{"retry_after_seconds":45}}}""",
                "c-10",
                "60",
            ),
        )
        assertEquals(
            ApiError.ServerInternal("c-11"),
            ServerErrorMapper.mapHttpError(
                500,
                """{"error":{"code":"internal","detail":{"correlation_id":"c-11"}}}""",
                "c-11",
                null,
            ),
        )
        assertEquals(
            ApiError.Timeout,
            ServerErrorMapper.mapHttpError(503, """{"error":{"code":"upstream_unavailable","detail":{"retry_after_seconds":2}}}""", "c-12", "2"),
        )
        assertEquals(ApiError.Timeout, ServerErrorMapper.mapTransportError(SocketTimeoutException("timeout")))
        assertEquals(ApiError.Offline, ServerErrorMapper.mapTransportError(UnknownHostException("offline")))
    }

    @Test
    fun configuresNonZeroTimeouts() {
        val client = MinyaHttpClientFactory.create()
        assertTrue(client.connectTimeoutMillis > 0)
        assertTrue(client.readTimeoutMillis > 0)
        assertTrue(client.writeTimeoutMillis > 0)
        assertTrue(client.callTimeoutMillis > 0)
    }

    @Test
    fun a2AuthErrorsAreMappedByErrorCodeAndEndpoint() = runTest {
        val authClient = SupabaseAuthClient(config(), MinyaHttpClientFactory.create())

        // Refused refresh -> RefreshRejected, never InvalidOtp
        server.enqueue(
            MockResponse.Builder()
                .code(400)
                .body("""{"error":"invalid_grant","error_description":"Invalid Refresh Token"}""")
                .build(),
        )
        assertEquals(AuthError.RefreshRejected, authClient.refreshSession("bad-refresh").exceptionOrNull())

        server.enqueue(
            MockResponse.Builder()
                .code(400)
                .body("""{"code":400,"error_code":"refresh_token_already_used","msg":"Already used"}""")
                .build(),
        )
        assertEquals(AuthError.RefreshRejected, authClient.refreshSession("used-refresh").exceptionOrNull())

        // 403 on /otp (not otp_disabled) -> ServerError, never InvalidOtp
        server.enqueue(
            MockResponse.Builder()
                .code(403)
                .body("""{"code":403,"error_code":"phone_provider_disabled","msg":"Disabled"}""")
                .build(),
        )
        assertTrue(authClient.sendOtp("+201012345678", createUser = true).exceptionOrNull() is AuthError.ServerError)

        // 403 on /verify maps by error_code first
        server.enqueue(
            MockResponse.Builder()
                .code(403)
                .body("""{"code":403,"error_code":"otp_expired","msg":"Token expired"}""")
                .build(),
        )
        assertEquals(AuthError.ExpiredOtp, authClient.verifyOtp("+201012345678", "123456").exceptionOrNull())

        server.enqueue(
            MockResponse.Builder()
                .code(403)
                .body("""{"code":403,"error_code":"otp_invalid","msg":"Invalid token"}""")
                .build(),
        )
        assertEquals(AuthError.InvalidOtp, authClient.verifyOtp("+201012345678", "123456").exceptionOrNull())
    }

    @Test
    fun a4CourierSendOtpSendsCreateUserFalseAndMapsUnknownNumber() = runTest {
        server.enqueue(
            MockResponse.Builder()
                .code(422)
                .body("""{"code":422,"error_code":"otp_disabled","msg":"Signups not allowed for otp"}""")
                .build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())

        val authClient = SupabaseAuthClient(config(), MinyaHttpClientFactory.create())

        val courierRes = authClient.sendOtp("+201099999988", createUser = false)
        assertEquals(AuthError.UserNotRegistered, courierRes.exceptionOrNull())
        val courierReq = server.takeRequest()
        assertTrue(
            "Courier /otp body must explicitly contain create_user:false",
            courierReq.body?.utf8()?.contains("\"create_user\":false") == true,
        )

        val customerRes = authClient.sendOtp("+201099999988", createUser = true)
        assertTrue(customerRes.isSuccess)
        val customerReq = server.takeRequest()
        assertTrue(
            "Customer /otp body must explicitly contain create_user:true",
            customerReq.body?.utf8()?.contains("\"create_user\":true") == true,
        )
    }

    @Test
    fun a5ProfileClientReadsV1Me() = runTest {
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"courier","name":"Dev Courier 1","city_id":"10000000-0000-4000-8000-000000000001"}""")
                .build(),
        )
        val profileClient = MinyaProfileClient(config(), MinyaHttpClientFactory.create())
        val res = profileClient.fetchMe("jwt-token-1")
        assertTrue(res.isSuccess)
        val profile = res.getOrThrow()
        assertEquals(UserRole.COURIER, profile.role)
        assertEquals("Dev Courier 1", profile.name)
        assertEquals("10000000-0000-4000-8000-000000000001", profile.cityId)

        val req = server.takeRequest()
        assertEquals("/v1/me", req.target)
        assertEquals("Bearer jwt-token-1", req.headers["Authorization"])
    }

    @Test
    fun a7AuthOtpAndVerifyPostsAreNotSilentlyRetriedOnConnectionDrop() = runTest {
        // 1. Prime a pooled keep-alive connection so OkHttp would retry on EOF if retryOnConnectionFailure were true.
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        // 2. Drop the pooled socket AFTER receiving POST /auth/v1/otp; a retrying client would hit the queued 200.
        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())

        // Even when passed a client with retryOnConnectionFailure=true, SupabaseAuthClient disables it.
        val authClient = SupabaseAuthClient(
            config(),
            MinyaHttpClientFactory.create(retryOnConnectionFailure = true),
        )

        assertTrue(authClient.sendOtp("+201012345678").isSuccess)
        assertEquals(1, server.requestCount)

        val otpFail = authClient.sendOtp("+201012345678")
        assertEquals(AuthError.Offline, otpFail.exceptionOrNull())
        assertEquals(2, server.requestCount)

        // 3. Re-prime keep-alive (consumes unused queued 200), then drop AFTER receiving POST /auth/v1/verify.
        assertTrue(authClient.sendOtp("+201012345678").isSuccess)
        assertEquals(3, server.requestCount)

        server.enqueue(MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build())
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"access_token":"a","refresh_token":"r","expires_in":3600}""")
                .build(),
        )

        val verifyFail = authClient.verifyOtp("+201012345678", "482915")
        assertEquals(AuthError.Offline, verifyFail.exceptionOrNull())
        assertEquals(4, server.requestCount)
    }

    @Test
    fun a8Http403MapsByErrorCodeFirst() {
        assertEquals(
            ApiError.GuardFailed("shift_required", "c-403-1"),
            ServerErrorMapper.mapHttpError(
                403,
                """{"error":{"code":"guard_failed:shift_required","detail":null}}""",
                "c-403-1",
                null,
            ),
        )
        assertEquals(
            ApiError.Unexpected(403, "forbidden", "c-403-2"),
            ServerErrorMapper.mapHttpError(
                403,
                """{"error":{"code":"forbidden","detail":null}}""",
                "c-403-2",
                null,
            ),
        )
        assertEquals(
            ApiError.Unexpected(403, null, "c-403-3"),
            ServerErrorMapper.mapHttpError(403, "", "c-403-3", null),
        )
    }
}
