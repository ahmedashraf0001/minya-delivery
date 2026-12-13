package com.minyadelivery.core.data

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.Clock
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaApiClient
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaProfileClient
import com.minyadelivery.core.network.SupabaseAuthClient
import com.minyadelivery.core.network.TokenResult
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private class InMemorySessionStorage(var stored: AuthSession? = null) : SessionStorage {
    var clearCalls = 0
    override fun load(): AuthSession? = stored
    override fun save(session: AuthSession) {
        stored = session
    }
    override fun clear() {
        clearCalls += 1
        stored = null
    }
}

class SessionManagerTest {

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
        supabasePublishableKey = "sb_publishable_test",
    )

    private fun authClient(timeoutSeconds: Long = 15): SupabaseAuthClient = SupabaseAuthClient(
        config = config(),
        httpClient = MinyaHttpClientFactory.create(
            connectTimeoutSeconds = timeoutSeconds,
            readTimeoutSeconds = timeoutSeconds,
            writeTimeoutSeconds = timeoutSeconds,
            callTimeoutSeconds = timeoutSeconds,
        ),
    )

    private fun profileClient(): MinyaProfileClient = MinyaProfileClient(
        config = config(),
        httpClient = MinyaHttpClientFactory.create(),
    )

    @Test
    fun parallelRefreshCallsTriggerOnlyOneNetworkRequest() = runTest {
        val nowSeconds = 1_700_000_000L
        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "expired-access-token",
                refreshToken = "refresh-token-1",
                expiresAtEpochSeconds = nowSeconds - 10,
                userId = "user-1",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "fresh-access-token",
                      "refresh_token": "refresh-token-2",
                      "expires_in": 3600,
                      "expires_at": ${nowSeconds + 3600},
                      "user": { "id": "user-1", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        val results = (1..10).map {
            async { manager.refreshAccessToken("expired-access-token") }
        }.awaitAll()

        assertEquals(1, server.requestCount)
        assertTrue(results.all { it == TokenResult.Token("fresh-access-token") })
        assertEquals("fresh-access-token", storage.stored?.accessToken)
        assertEquals("refresh-token-2", storage.stored?.refreshToken)
        assertEquals(UserRole.CUSTOMER, storage.stored?.role)
    }

    @Test
    fun signOutRemovesStoredSessionEvenIfLogoutNetworkFails() = runTest {
        val nowSeconds = 1_700_000_000L
        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "valid-token",
                refreshToken = "refresh-1",
                expiresAtEpochSeconds = nowSeconds + 3600,
                userId = "user-1",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        )
        server.enqueue(MockResponse.Builder().code(500).body("""{"msg":"error"}""").build())

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        manager.signOut()
        assertNull(storage.stored)
        assertTrue(storage.clearCalls >= 1)
        assertEquals(SessionState.SignedOut, manager.sessionState.value)
    }

    @Test
    fun a1DefiniteRefreshRejectionSignsOutAndClearsStorage() = runTest {
        val nowSeconds = 1_700_000_000L
        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "old-token",
                refreshToken = "revoked-refresh",
                expiresAtEpochSeconds = nowSeconds - 5,
                userId = "user-1",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(400)
                .body("""{"error":"invalid_grant","error_description":"Invalid Refresh Token"}""")
                .build(),
        )

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        val refreshed = manager.refreshAccessToken("old-token")
        assertEquals(TokenResult.SignedOut, refreshed)
        assertNull(storage.stored)
        assertEquals(SessionState.SignedOut, manager.sessionState.value)
    }

    @Test
    fun a1Transient500And429AndNetworkAndTimeoutRefreshKeepSessionAndFailRequestProperly() = runTest {
        val nowSeconds = 1_700_000_000L
        val original = AuthSession(
            accessToken = "old-token",
            refreshToken = "good-refresh",
            expiresAtEpochSeconds = nowSeconds - 5,
            userId = "user-1",
            phone = "+201012345678",
            role = UserRole.CUSTOMER,
        )
        val storage = InMemorySessionStorage(original)

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(timeoutSeconds = 1),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )
        val apiClient = MinyaApiClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(),
            tokenProvider = manager,
        )

        // 1. 500 during refresh -> keeps session & stored tokens, API fails as ServerInternal
        server.enqueue(MockResponse.Builder().code(500).body("""{"msg":"upstream error"}""").build())
        val r500 = apiClient.get("/v1/orders")
        assertTrue(r500.exceptionOrNull() is ApiError.ServerInternal)
        assertEquals(original, storage.stored)
        assertEquals(SessionState.SignedIn(original), manager.sessionState.value)

        // 2. 429 during refresh -> keeps session & stored tokens, API fails as RateLimited
        server.enqueue(
            MockResponse.Builder()
                .code(429)
                .addHeader("Retry-After", "30")
                .body("""{"code":429,"error_code":"over_request_rate_limit"}""")
                .build(),
        )
        val r429 = apiClient.get("/v1/orders")
        assertEquals(ApiError.RateLimited(30), r429.exceptionOrNull())
        assertEquals(original, storage.stored)
        assertEquals(SessionState.SignedIn(original), manager.sessionState.value)

        // 3. Timeout during refresh -> keeps session & stored tokens, API fails as Timeout/Offline
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .headersDelay(2_000, TimeUnit.MILLISECONDS)
                .body("""{"access_token":"late","refresh_token":"late","expires_in":3600}""")
                .build(),
        )
        val rTimeout = apiClient.get("/v1/orders")
        assertTrue(
            "Timeout refresh must fail as Timeout or Offline, got ${rTimeout.exceptionOrNull()}",
            rTimeout.exceptionOrNull() is ApiError.Timeout || rTimeout.exceptionOrNull() is ApiError.Offline,
        )
        assertEquals(original, storage.stored)
        assertEquals(SessionState.SignedIn(original), manager.sessionState.value)

        // 4. Network error (server closed) -> keeps session & stored tokens, API fails as Offline
        server.close()
        val rOffline = apiClient.get("/v1/orders")
        assertEquals(ApiError.Offline, rOffline.exceptionOrNull())
        assertEquals(original, storage.stored)
        assertEquals(SessionState.SignedIn(original), manager.sessionState.value)
    }

    @Test
    fun a1SignOutDuringRunningRefreshStaysSignedOut() = runTest {
        val nowSeconds = 1_700_000_000L
        val refreshStarted = CountDownLatch(1)
        val allowRefreshReturn = CountDownLatch(1)

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.target.startsWith("/auth/v1/token")) {
                    refreshStarted.countDown()
                    allowRefreshReturn.await(5, TimeUnit.SECONDS)
                    return MockResponse.Builder()
                        .code(200)
                        .body(
                            """
                            {
                              "access_token": "zombie-token",
                              "refresh_token": "zombie-refresh",
                              "expires_in": 3600,
                              "expires_at": ${nowSeconds + 3600},
                              "user": { "id": "user-1", "phone": "+201012345678" }
                            }
                            """.trimIndent(),
                        )
                        .build()
                }
                return MockResponse.Builder().code(200).body("""{}""").build()
            }
        }

        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "old-token",
                refreshToken = "refresh-1",
                expiresAtEpochSeconds = nowSeconds - 5,
                userId = "user-1",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        )
        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        val refreshJob = async(Dispatchers.IO) {
            manager.refreshAccessToken("old-token")
        }
        assertTrue(
            "Refresh request should reach server",
            withContext(Dispatchers.IO) { refreshStarted.await(5, TimeUnit.SECONDS) },
        )

        // Sign out while the refresh request is still blocked in flight!
        manager.signOut()
        assertEquals(SessionState.SignedOut, manager.sessionState.value)
        assertNull(storage.stored)

        // Now let the in-flight refresh finish with 200 OK
        allowRefreshReturn.countDown()
        val refreshOutcome = refreshJob.await()

        assertEquals(TokenResult.SignedOut, refreshOutcome)
        assertEquals(SessionState.SignedOut, manager.sessionState.value)
        assertNull("Sign-out during running refresh must not restore stored tokens", storage.stored)
    }

    @Test
    fun a3ThrowingStorageOnSaveKeepsSessionInMemoryWithoutCrashing() = runTest {
        val throwingStorage = object : SessionStorage {
            override fun load(): AuthSession? = null
            override fun save(session: AuthSession) {
                throw IllegalStateException("Keystore unavailable")
            }
            override fun clear() {}
        }
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-mem",
                      "refresh_token": "ref-mem",
                      "expires_in": 3600,
                      "expires_at": 1700003600,
                      "user": { "id": "u-mem", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"customer","name":"Mem Customer","city_id":null}""")
                .build(),
        )
        val manager = SessionManager(
            storage = throwingStorage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { 1_700_000_000_000L },
        )
        val res = manager.verifyOtp("+201012345678", "482915")
        assertTrue(res.isSuccess)
        assertTrue(manager.sessionState.value is SessionState.SignedIn)
        assertEquals(TokenResult.Token("tok-mem"), manager.currentAccessToken())
    }

    @Test
    fun a5VerifyOtpRejectsWrongRoleAndSignsOut() = runTest {
        val storage = InMemorySessionStorage()
        // 1. /auth/v1/verify returns session
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-cust",
                      "refresh_token": "ref-cust",
                      "expires_in": 3600,
                      "expires_at": 1700003600,
                      "user": { "id": "u-1", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        // 2. /v1/me returns customer role, but this is the COURIER app!
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"customer","name":"Not A Courier","city_id":null}""")
                .build(),
        )
        // 3. Best-effort remote /logout
        server.enqueue(MockResponse.Builder().code(204).build())

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.COURIER,
            createUserOnOtp = false,
            clock = Clock { 1_700_000_000_000L },
        )

        val res = manager.verifyOtp("+201012345678", "482915")
        assertEquals(AuthError.WrongAccountRole, res.exceptionOrNull())
        assertEquals(SessionState.SignedOut, manager.sessionState.value)
        assertNull(storage.stored)
    }

    @Test
    fun a5StartupMeCheckSignsOutWrongRoleWhenOnlineAndContinuesWithStoredRoleWhenOffline() = runTest {
        val nowSeconds = 1_700_000_000L
        val storedCourier = AuthSession(
            accessToken = "tok-cour",
            refreshToken = "ref-cour",
            expiresAtEpochSeconds = nowSeconds + 3600,
            userId = "u-cour",
            phone = "+201123456789",
            role = UserRole.COURIER,
        )

        // 1. Online startup where role was changed to customer -> signs out with WrongAccountRole notice
        val storageOnline = InMemorySessionStorage(storedCourier)
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"customer","name":"Demoted User","city_id":null}""")
                .build(),
        )
        server.enqueue(MockResponse.Builder().code(204).build())

        val onlineManager = SessionManager(
            storage = storageOnline,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.COURIER,
            createUserOnOtp = false,
            clock = Clock { nowSeconds * 1000L },
        )
        onlineManager.verifySessionRole()
        assertEquals(SessionState.SignedOut, onlineManager.sessionState.value)
        assertEquals(AuthError.WrongAccountRole, onlineManager.sessionNotice.value)
        assertNull(storageOnline.stored)

        // 2. Offline startup -> keeps session and continues with stored COURIER role
        server.close()
        val storageOffline = InMemorySessionStorage(storedCourier)
        val offlineManager = SessionManager(
            storage = storageOffline,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.COURIER,
            createUserOnOtp = false,
            clock = Clock { nowSeconds * 1000L },
        )
        offlineManager.verifySessionRole()
        assertEquals(SessionState.SignedIn(storedCourier), offlineManager.sessionState.value)
        assertEquals(storedCourier, storageOffline.stored)
        assertNull(offlineManager.sessionNotice.value)
    }

    @Test
    fun b1StaleVerifySessionRoleWrongRoleAnd401NeverTouchNewSession() = runTest {
        val nowSeconds = 1_700_000_000L
        val meS1Started = CountDownLatch(1)
        val releaseMeS1 = CountDownLatch(1)
        val meS2Started = CountDownLatch(1)
        val releaseMeS2 = CountDownLatch(1)
        val s2MeShouldHold = AtomicBoolean(false)
        val s3MeShouldFail401 = AtomicBoolean(false)
        val verifyCallCount = AtomicInteger(0)
        val s3MeCalls = AtomicInteger(0)

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val auth = request.headers["Authorization"].orEmpty()
                return when {
                    request.target.startsWith("/auth/v1/verify") -> {
                        val n = verifyCallCount.incrementAndGet() + 1
                        MockResponse.Builder()
                            .code(200)
                            .body(
                                """
                                {
                                  "access_token": "tok-s$n",
                                  "refresh_token": "ref-s$n",
                                  "expires_in": 3600,
                                  "expires_at": ${nowSeconds + 3600},
                                  "user": { "id": "user-$n", "phone": "+20101234567$n" }
                                }
                                """.trimIndent(),
                            )
                            .build()
                    }
                    request.target.startsWith("/auth/v1/logout") ->
                        MockResponse.Builder().code(204).build()
                    request.target.startsWith("/v1/me") && auth == "Bearer tok-s1" -> {
                        meS1Started.countDown()
                        releaseMeS1.await(5, TimeUnit.SECONDS)
                        // Stale S1 returns wrong role (courier for customer app)
                        MockResponse.Builder()
                            .code(200)
                            .body("""{"role":"courier","name":"Old Session Wrong Role","city_id":null}""")
                            .build()
                    }
                    request.target.startsWith("/v1/me") && auth == "Bearer tok-s2" -> {
                        if (s2MeShouldHold.get()) {
                            meS2Started.countDown()
                            releaseMeS2.await(5, TimeUnit.SECONDS)
                            // Stale S2 returns 401
                            MockResponse.Builder()
                                .code(401)
                                .body("""{"error":{"code":"unauthenticated"}}""")
                                .build()
                        } else {
                            MockResponse.Builder()
                                .code(200)
                                .body("""{"role":"customer","name":"Session 2","city_id":null}""")
                                .build()
                        }
                    }
                    request.target.startsWith("/v1/me") && auth == "Bearer tok-s3" -> {
                        s3MeCalls.incrementAndGet()
                        if (s3MeShouldFail401.get()) {
                            MockResponse.Builder()
                                .code(401)
                                .body("""{"error":{"code":"unauthenticated"}}""")
                                .build()
                        } else {
                            MockResponse.Builder()
                                .code(200)
                                .body("""{"role":"customer","name":"Session 3","city_id":null}""")
                                .build()
                        }
                    }
                    else -> MockResponse.Builder().code(400).body("""{"error":"invalid_grant"}""").build()
                }
            }
        }

        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "tok-s1",
                refreshToken = "ref-s1",
                expiresAtEpochSeconds = nowSeconds + 3600,
                userId = "user-1",
                phone = "+201012345671",
                role = UserRole.CUSTOMER,
            ),
        )
        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        // Part 1: Hold /v1/me for S1, sign out, sign in S2, release S1 /v1/me with WRONG ROLE
        val staleWrongRoleJob = async(Dispatchers.IO) { manager.verifySessionRole() }
        assertTrue(
            "S1 /v1/me should start",
            withContext(Dispatchers.IO) { meS1Started.await(5, TimeUnit.SECONDS) },
        )

        manager.signOut()
        val s2Result = manager.verifyOtp("+201012345672", "482915")
        assertTrue(s2Result.isSuccess)
        assertEquals("tok-s2", (manager.sessionState.value as? SessionState.SignedIn)?.session?.accessToken)

        releaseMeS1.countDown()
        staleWrongRoleJob.await()

        val afterWrongRole = manager.sessionState.value as? SessionState.SignedIn
        assertEquals("Session 2 must survive stale wrong-role /v1/me", "tok-s2", afterWrongRole?.session?.accessToken)
        assertEquals("tok-s2", storage.stored?.accessToken)
        assertNull("Stale wrong-role must not set sessionNotice", manager.sessionNotice.value)

        // Part 2: Hold /v1/me for S2, sign out, sign in S3, release S2 /v1/me with 401
        s2MeShouldHold.set(true)
        val stale401Job = async(Dispatchers.IO) { manager.verifySessionRole() }
        assertTrue(
            "S2 /v1/me should start",
            withContext(Dispatchers.IO) { meS2Started.await(5, TimeUnit.SECONDS) },
        )

        manager.signOut()
        val s3Result = manager.verifyOtp("+201012345673", "482915")
        assertTrue(s3Result.isSuccess)
        assertEquals("tok-s3", (manager.sessionState.value as? SessionState.SignedIn)?.session?.accessToken)

        s3MeShouldFail401.set(true)
        val s3MeCallsBeforeStaleRelease = s3MeCalls.get()
        releaseMeS2.countDown()
        stale401Job.await()
        assertEquals(
            "Stale S2 job must not make any /v1/me call with Session 3's token",
            s3MeCallsBeforeStaleRelease,
            s3MeCalls.get(),
        )

        val after401 = manager.sessionState.value as? SessionState.SignedIn
        assertEquals("Session 3 must survive stale 401 /v1/me", "tok-s3", after401?.session?.accessToken)
        assertEquals("tok-s3", storage.stored?.accessToken)
        assertNull("Stale 401 must not set sessionNotice", manager.sessionNotice.value)
    }

    @Test
    fun b2VerifyOtpKeepsUncheckedSessionOnTransientMeErrorsSurvivesRestartAndResolvesOrSignsOutLater() = runTest {
        val nowSeconds = 1_700_000_000L
        val rolesToTest = listOf(UserRole.CUSTOMER to true, UserRole.COURIER to false)

        for ((expectedRole, createUser) in rolesToTest) {
            val otherRole = if (expectedRole == UserRole.CUSTOMER) UserRole.COURIER else UserRole.CUSTOMER

            // 1. 500 on /v1/me after valid OTP -> keeps session with role == null, survives restart, resolves on retry
            val storage500 = InMemorySessionStorage()
            server.enqueue(
                MockResponse.Builder()
                    .code(200)
                    .body(
                        """
                        {
                          "access_token": "tok-unchecked-500",
                          "refresh_token": "ref-unchecked-500",
                          "expires_in": 3600,
                          "expires_at": ${nowSeconds + 3600},
                          "user": { "id": "u-500", "phone": "+201012345678" }
                        }
                        """.trimIndent(),
                    )
                    .build(),
            )
            server.enqueue(MockResponse.Builder().code(500).body("""{"error":{"code":"internal"}}""").build())
            // Retry on restart still gets 429 -> stays unchecked
            server.enqueue(
                MockResponse.Builder()
                    .code(429)
                    .addHeader("Retry-After", "10")
                    .body("""{"error":{"code":"rate_limited"}}""")
                    .build(),
            )
            // Next retry succeeds with expectedRole -> promotes to verified role
            server.enqueue(
                MockResponse.Builder()
                    .code(200)
                    .body("""{"role":"${expectedRole.wireValue}","name":"Verified User","city_id":null}""")
                    .build(),
            )

            val manager1 = SessionManager(
                storage = storage500,
                authClient = authClient(),
                profileFetcher = profileClient(),
                expectedRole = expectedRole,
                createUserOnOtp = createUser,
                clock = Clock { nowSeconds * 1000L },
            )
            val verifyRes = manager1.verifyOtp("+201012345678", "482915")
            assertTrue("verifyOtp must succeed with unchecked role on 500 /v1/me for $expectedRole", verifyRes.isSuccess)
            assertNull("role must be null (unchecked) after 500 /v1/me", verifyRes.getOrNull()?.role)
            assertEquals(verifyRes.getOrNull(), (manager1.sessionState.value as? SessionState.SignedIn)?.session)
            assertEquals(verifyRes.getOrNull(), storage500.stored)

            // Simulate app restart with same storage
            val restarted = SessionManager(
                storage = storage500,
                authClient = authClient(),
                profileFetcher = profileClient(),
                expectedRole = expectedRole,
                createUserOnOtp = createUser,
                clock = Clock { nowSeconds * 1000L },
            )
            val loadedAfterRestart = (restarted.sessionState.value as? SessionState.SignedIn)?.session
            assertEquals("tok-unchecked-500", loadedAfterRestart?.accessToken)
            assertNull("Unchecked role must survive restart", loadedAfterRestart?.role)

            // Retry hits 429 -> still kept as unchecked, not signed out
            restarted.verifySessionRole()
            val after429 = (restarted.sessionState.value as? SessionState.SignedIn)?.session
            assertEquals("tok-unchecked-500", after429?.accessToken)
            assertNull(after429?.role)

            // Retry succeeds with expected role -> role populated and persisted
            restarted.verifySessionRole()
            val afterOk = (restarted.sessionState.value as? SessionState.SignedIn)?.session
            assertEquals(expectedRole, afterOk?.role)
            assertEquals(expectedRole, storage500.stored?.role)

            // 2. Wrong role discovered later on an unchecked session -> signs out with WrongAccountRole
            val storageWrong = InMemorySessionStorage(
                AuthSession(
                    accessToken = "tok-unchecked-wrong",
                    refreshToken = "ref-unchecked-wrong",
                    expiresAtEpochSeconds = nowSeconds + 3600,
                    userId = "u-wrong",
                    phone = "+201012345678",
                    role = null,
                ),
            )
            server.enqueue(
                MockResponse.Builder()
                    .code(200)
                    .body("""{"role":"${otherRole.wireValue}","name":"Wrong Role Later","city_id":null}""")
                    .build(),
            )
            server.enqueue(MockResponse.Builder().code(204).build())

            val wrongManager = SessionManager(
                storage = storageWrong,
                authClient = authClient(),
                profileFetcher = profileClient(),
                expectedRole = expectedRole,
                createUserOnOtp = createUser,
                clock = Clock { nowSeconds * 1000L },
            )
            wrongManager.verifySessionRole()
            assertEquals(SessionState.SignedOut, wrongManager.sessionState.value)
            assertEquals(AuthError.WrongAccountRole, wrongManager.sessionNotice.value)
            assertNull(storageWrong.stored)
        }
    }

    @Test
    fun b2VerifyOtpKeepsUncheckedSessionOnTimeoutAndOfflineMeErrors() = runTest {
        val nowSeconds = 1_700_000_000L

        // 1. Timeout on /v1/me -> keeps unchecked session (role == null)
        val storageTimeout = InMemorySessionStorage()
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-timeout",
                      "refresh_token": "ref-timeout",
                      "expires_in": 3600,
                      "expires_at": ${nowSeconds + 3600},
                      "user": { "id": "u-to", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .headersDelay(2_000, TimeUnit.MILLISECONDS)
                .body("""{"role":"customer","name":"Slow","city_id":null}""")
                .build(),
        )
        val slowProfileClient = MinyaProfileClient(
            config = config(),
            httpClient = MinyaHttpClientFactory.create(
                connectTimeoutSeconds = 1,
                readTimeoutSeconds = 1,
                writeTimeoutSeconds = 1,
                callTimeoutSeconds = 1,
            ),
        )
        val timeoutManager = SessionManager(
            storage = storageTimeout,
            authClient = authClient(),
            profileFetcher = slowProfileClient,
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )
        val timeoutRes = timeoutManager.verifyOtp("+201012345678", "482915")
        assertTrue(timeoutRes.isSuccess)
        assertNull(timeoutRes.getOrNull()?.role)
        assertEquals(timeoutRes.getOrNull(), storageTimeout.stored)

        // 2. Network/offline error on /v1/me -> keeps unchecked session (role == null)
        val storageOffline = InMemorySessionStorage()
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-offline",
                      "refresh_token": "ref-offline",
                      "expires_in": 3600,
                      "expires_at": ${nowSeconds + 3600},
                      "user": { "id": "u-off", "phone": "+201123456789" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        val offlineProfileClient = MinyaProfileClient(
            config = ApiConfig(
                apiBaseUrl = "http://127.0.0.1:1",
                supabaseUrl = config().supabaseUrl,
                supabasePublishableKey = "sb_publishable_test",
            ),
            httpClient = MinyaHttpClientFactory.create(connectTimeoutSeconds = 1, callTimeoutSeconds = 2),
        )
        val offlineManager = SessionManager(
            storage = storageOffline,
            authClient = authClient(),
            profileFetcher = offlineProfileClient,
            expectedRole = UserRole.COURIER,
            createUserOnOtp = false,
            clock = Clock { nowSeconds * 1000L },
        )
        val offlineRes = offlineManager.verifyOtp("+201123456789", "482915")
        assertTrue(offlineRes.isSuccess)
        assertNull(offlineRes.getOrNull()?.role)
        assertEquals(offlineRes.getOrNull(), storageOffline.stored)
    }

    @Test
    fun b3UnauthenticatedFromMeStraightAfterSuccessfulRefreshDoesNotSignOut() = runTest {
        val nowSeconds = 1_700_000_000L
        val storage = InMemorySessionStorage(
            AuthSession(
                accessToken = "tok-initial",
                refreshToken = "ref-initial",
                expiresAtEpochSeconds = nowSeconds + 3600,
                userId = "u-b3",
                phone = "+201012345678",
                role = UserRole.CUSTOMER,
            ),
        )
        // 1. /v1/me returns 401
        server.enqueue(MockResponse.Builder().code(401).body("""{"error":{"code":"unauthenticated"}}""").build())
        // 2. Token refresh succeeds
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-refreshed",
                      "refresh_token": "ref-refreshed",
                      "expires_in": 3600,
                      "expires_at": ${nowSeconds + 3600},
                      "user": { "id": "u-b3", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        // 3. /v1/me straight after successful refresh STILL returns 401 -> must count as server error, NOT sign-out
        server.enqueue(MockResponse.Builder().code(401).body("""{"error":{"code":"unauthenticated"}}""").build())

        val manager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { nowSeconds * 1000L },
        )

        manager.verifySessionRole()

        val state = manager.sessionState.value as? SessionState.SignedIn
        assertEquals("401 straight after refresh must not sign out", "tok-refreshed", state?.session?.accessToken)
        assertEquals("tok-refreshed", storage.stored?.accessToken)
        assertNull(manager.sessionNotice.value)
    }

    private val now = 1_700_000_000L

    private fun session(user: String = "user-1", role: UserRole? = UserRole.CUSTOMER, expired: Boolean = false) = AuthSession(
        accessToken = "token",
        refreshToken = "refresh",
        expiresAtEpochSeconds = if (expired) now - 5 else now + 3600,
        userId = user,
        phone = "+201000000000",
        role = role,
    )

    /** Records what was visible when the user's data was cleared. */
    private inner class Phone(stored: AuthSession?) {
        val storage = InMemorySessionStorage(stored)
        var clears = 0
        var signedInWhenCleared = false
        val manager: SessionManager = SessionManager(
            storage = storage,
            authClient = authClient(),
            profileFetcher = profileClient(),
            expectedRole = UserRole.CUSTOMER,
            clock = Clock { now * 1000L },
            userLocalData = { cleared() },
        )

        @Suppress("UNNECESSARY_SAFE_CALL")
        private fun cleared() {
            clears += 1
            signedInWhenCleared = manager?.sessionState?.value is SessionState.SignedIn
        }
    }

    private fun enqueue(code: Int, body: String) = server.enqueue(MockResponse.Builder().code(code).body(body).build())

    @Test
    fun everyWayOutClearsTheUsersDataBeforeSignedOutIsVisible() = runTest {
        val button = Phone(session())
        enqueue(204, "")
        button.manager.signOut()

        val revoked = Phone(session(expired = true))
        enqueue(400, """{"error_code":"refresh_token_not_found","msg":"x"}""")
        revoked.manager.currentAccessToken()

        val wrongRole = Phone(session(role = null))
        enqueue(200, """{"id":"user-1","role":"courier","name":"x","phone":"+201000000000"}""")
        enqueue(204, "")
        wrongRole.manager.verifySessionRole()

        listOf(button, revoked, wrongRole).forEachIndexed { i, phone ->
            assertEquals("way $i", SessionState.SignedOut, phone.manager.sessionState.value)
            assertEquals("way $i", 1, phone.clears)
            assertTrue("way $i", phone.signedInWhenCleared)
        }
    }

    @Test
    fun startingSignedOutFinishesAnInterruptedClearing() {
        assertEquals(1, Phone(null).clears)
        assertEquals(1, Phone(session(role = UserRole.COURIER)).clears)
        assertEquals(0, Phone(session()).clears)
    }

    @Test
    fun googleSignInPostsIdTokenChecksRoleAndKeepsEmptyPhoneUntilConfirmed() = runTest {
        enqueue(200, """{"access_token":"g-tok","refresh_token":"g-ref","expires_in":3600,"expires_at":${now + 3600},"user":{"id":"g-1","phone":""}}""")
        enqueue(200, """{"role":"customer","name":"","city_id":null,"phone":null}""")
        val phone = Phone(null)
        val res = phone.manager.signInWithGoogle("id-token-1", "raw-nonce")
        assertTrue(res.isSuccess)
        val tokenRequest = server.takeRequest()
        assertEquals("/auth/v1/token?grant_type=id_token", tokenRequest.target)
        val body = tokenRequest.body?.utf8().orEmpty()
        assertTrue(body, body.contains("\"provider\":\"google\"") && body.contains("\"id_token\":\"id-token-1\"") && body.contains("\"nonce\":\"raw-nonce\""))
        val signedIn = phone.manager.sessionState.value as SessionState.SignedIn
        assertEquals("", signedIn.session.phone)
        assertEquals(UserRole.CUSTOMER, signedIn.session.role)

        // Still waiting for the WhatsApp message: nothing changes.
        enqueue(200, """{"role":"customer","name":"","city_id":null,"phone":null}""")
        assertEquals(null, phone.manager.refreshConfirmedPhone().getOrNull())
        // The message arrived: the session and the stored copy get the number.
        enqueue(200, """{"role":"customer","name":"","city_id":null,"phone":"+201012345678"}""")
        assertEquals("+201012345678", phone.manager.refreshConfirmedPhone().getOrNull())
        assertEquals("+201012345678", (phone.manager.sessionState.value as SessionState.SignedIn).session.phone)
        assertEquals("+201012345678", phone.storage.load()?.phone)
    }

    @Test
    fun googleSignInForAnotherRoleIsRefusedAndNothingKept() = runTest {
        enqueue(200, """{"access_token":"g-tok","refresh_token":"g-ref","expires_in":3600,"expires_at":${now + 3600},"user":{"id":"g-2"}}""")
        enqueue(200, """{"role":"courier","name":"","city_id":null,"phone":"+201112345678"}""")
        enqueue(204, "")
        val phone = Phone(null)
        val res = phone.manager.signInWithGoogle("id-token-2", null)
        assertEquals(AuthError.WrongAccountRole, res.exceptionOrNull())
        assertTrue(phone.manager.sessionState.value is SessionState.SignedOut)
        assertEquals(null, phone.storage.load())
    }

    @Test
    fun rejectedGoogleTokenIsAnAuthError() = runTest {
        enqueue(400, """{"error_code":"bad_jwt","msg":"invalid id token"}""")
        val res = Phone(null).manager.signInWithGoogle("bad", null)
        assertEquals(AuthError.RefreshRejected, res.exceptionOrNull())
    }

    @Test
    fun verifySessionRoleSyncsConfirmedPhoneIntoExistingSession() = runTest {
        val initial = session(role = UserRole.CUSTOMER).copy(phone = "")
        val phone = Phone(initial)
        enqueue(200, """{"role":"customer","name":"","city_id":null,"phone":"+201012345678"}""")
        phone.manager.verifySessionRole()
        val updated = (phone.manager.sessionState.value as SessionState.SignedIn).session
        assertEquals("+201012345678", updated.phone)
        assertEquals("+201012345678", phone.storage.load()?.phone)
    }
}
