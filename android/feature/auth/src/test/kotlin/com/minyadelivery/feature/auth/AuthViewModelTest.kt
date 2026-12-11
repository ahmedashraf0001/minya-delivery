package com.minyadelivery.feature.auth

import androidx.lifecycle.SavedStateHandle
import com.minyadelivery.core.data.SessionManager
import com.minyadelivery.core.data.SessionStorage
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.Clock
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.core.network.ApiConfig
import com.minyadelivery.core.network.MinyaHttpClientFactory
import com.minyadelivery.core.network.MinyaProfileClient
import com.minyadelivery.core.network.SupabaseAuthClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private class FakeStorage(var session: AuthSession? = null) : SessionStorage {
    override fun load(): AuthSession? = session
    override fun save(session: AuthSession) {
        this.session = session
    }
    override fun clear() {
        session = null
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class AuthViewModelTest {

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.close()
        Dispatchers.resetMain()
    }

    private fun createSessionManager(
        expectedRole: UserRole = UserRole.CUSTOMER,
        createUserOnOtp: Boolean = (expectedRole == UserRole.CUSTOMER),
        storage: SessionStorage = FakeStorage(),
        baseUrl: String = server.url("/").toString().trimEnd('/'),
    ): SessionManager {
        val cfg = ApiConfig(
            apiBaseUrl = baseUrl,
            supabaseUrl = baseUrl,
            supabasePublishableKey = "sb_publishable_test",
        )
        val http = MinyaHttpClientFactory.create()
        val authClient = SupabaseAuthClient(
            config = cfg,
            httpClient = http,
            ioDispatcher = testDispatcher,
        )
        val profileClient = MinyaProfileClient(
            config = cfg,
            httpClient = http,
            ioDispatcher = testDispatcher,
        )
        return SessionManager(
            storage = storage,
            authClient = authClient,
            profileFetcher = profileClient,
            expectedRole = expectedRole,
            createUserOnOtp = createUserOnOtp,
        )
    }

    @Test
    fun invalidPhoneShowsErrorAndKeepsInputWithoutNetworkCall() = runTest(testDispatcher) {
        val vm = AuthViewModel(createSessionManager(), SavedStateHandle())
        vm.onPhoneChanged("01312345678")
        vm.onSubmitPhone()
        runCurrent()

        assertEquals(AuthStep.PHONE, vm.uiState.value.step)
        assertEquals("01312345678", vm.uiState.value.phoneInput)
        assertEquals(AuthUiError.InvalidPhone, vm.uiState.value.error)
        assertEquals(0, server.requestCount)
    }

    @Test
    fun wrongExpiredRateLimitedAndOfflineKeepTypedOtpCode() = runTest(testDispatcher) {
        // 1. Send OTP succeeds
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        // 2. Wrong code
        server.enqueue(
            MockResponse.Builder()
                .code(403)
                .body("""{"code":403,"error_code":"otp_invalid","msg":"Token is invalid"}""")
                .build(),
        )
        // 3. Expired code
        server.enqueue(
            MockResponse.Builder()
                .code(403)
                .body("""{"code":403,"error_code":"otp_expired","msg":"Token has expired"}""")
                .build(),
        )
        // 4. Too many tries
        server.enqueue(
            MockResponse.Builder()
                .code(429)
                .addHeader("Retry-After", "45")
                .body("""{"code":429,"error_code":"over_request_rate_limit","msg":"Rate limit exceeded"}""")
                .build(),
        )

        val baseMs = 1_700_000_000_000L
        val clock = Clock { baseMs + testScheduler.currentTime }
        val repo = createSessionManager()
        val vm = AuthViewModel(repo, SavedStateHandle(), clock = clock)

        vm.onPhoneChanged("01012345678")
        vm.onSubmitPhone()
        runCurrent()

        assertEquals(AuthStep.OTP, vm.uiState.value.step)
        assertEquals("+201012345678", vm.uiState.value.canonicalPhone)
        assertEquals(60, vm.uiState.value.resendSecondsRemaining)

        // Advance 2 seconds and verify countdown ticks
        advanceTimeBy(2_000L)
        runCurrent()
        assertEquals(58, vm.uiState.value.resendSecondsRemaining)

        vm.onOtpChanged("482900")
        vm.onSubmitOtp()
        runCurrent()
        assertEquals(AuthUiError.InvalidOtp, vm.uiState.value.error)
        assertEquals("482900", vm.uiState.value.otpInput)

        vm.onSubmitOtp()
        runCurrent()
        assertEquals(AuthUiError.ExpiredOtp, vm.uiState.value.error)
        assertEquals("482900", vm.uiState.value.otpInput)

        vm.onSubmitOtp()
        runCurrent()
        assertEquals(AuthUiError.TooManyAttempts(45), vm.uiState.value.error)
        assertEquals("482900", vm.uiState.value.otpInput)

        // 5. Offline (closed server)
        server.close()
        vm.onSubmitOtp()
        runCurrent()
        assertEquals(AuthUiError.Offline, vm.uiState.value.error)
        assertEquals("482900", vm.uiState.value.otpInput)
    }

    @Test
    fun survivesProcessDeathWhileTypingOtpAndRestoresCountdown() = runTest(testDispatcher) {
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        val baseMs = 1_700_000_000_000L
        val clock = Clock { baseMs + testScheduler.currentTime }
        val savedState = SavedStateHandle()
        val repo = createSessionManager()

        val vmBeforeDeath = AuthViewModel(repo, savedState, clock = clock, resendCooldownSeconds = 60)
        vmBeforeDeath.onPhoneChanged("01012345678")
        vmBeforeDeath.onSubmitPhone()
        runCurrent()

        vmBeforeDeath.onOtpChanged("4829")
        assertEquals(AuthStep.OTP, vmBeforeDeath.uiState.value.step)
        assertEquals("4829", vmBeforeDeath.uiState.value.otpInput)

        // Simulate 15 seconds passing across process death and recreation with same SavedStateHandle
        advanceTimeBy(15_000L)
        runCurrent()
        val vmAfterDeath = AuthViewModel(repo, savedState, clock = clock, resendCooldownSeconds = 60)

        assertEquals(AuthStep.OTP, vmAfterDeath.uiState.value.step)
        assertEquals("01012345678", vmAfterDeath.uiState.value.phoneInput)
        assertEquals("+201012345678", vmAfterDeath.uiState.value.canonicalPhone)
        assertEquals("4829", vmAfterDeath.uiState.value.otpInput)
        assertEquals(45, vmAfterDeath.uiState.value.resendSecondsRemaining)
    }

    @Test
    fun smsAutofillExtractsCodeAndVerifiesSuccessfullyWithMeCheck() = runTest(testDispatcher) {
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-1",
                      "refresh_token": "ref-1",
                      "expires_in": 3600,
                      "expires_at": 1700003600,
                      "user": { "id": "u-1", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"customer","name":"Dev Customer 1","city_id":"10000000-0000-4000-8000-000000000001"}""")
                .build(),
        )
        val clock = Clock { 1_700_000_000_000L + testScheduler.currentTime }
        val storage = FakeStorage()
        val repo = createSessionManager(expectedRole = UserRole.CUSTOMER, storage = storage)
        val vm = AuthViewModel(repo, SavedStateHandle(), clock = clock)
        vm.onPhoneChanged("01012345678")
        vm.onSubmitPhone()
        runCurrent()

        vm.onSmsMessageReceived("كود الدخول لتطبيق مشوار هو 482915")
        assertEquals("482915", vm.uiState.value.otpInput)

        vm.onSubmitOtp()
        advanceUntilIdle()

        assertTrue(repo.sessionState.value is SessionState.SignedIn)
        val signedIn = (repo.sessionState.value as SessionState.SignedIn).session
        assertEquals("+201012345678", signedIn.phone)
        assertEquals(UserRole.CUSTOMER, signedIn.role)
        assertEquals(UserRole.CUSTOMER, storage.session?.role)
        assertEquals(AuthStep.PHONE, vm.uiState.value.step)
        assertEquals("", vm.uiState.value.otpInput)
    }

    @Test
    fun a4CourierUnknownNumberShowsUserNotRegisteredAndSendsCreateUserFalse() = runTest(testDispatcher) {
        server.enqueue(
            MockResponse.Builder()
                .code(422)
                .body("""{"code":422,"error_code":"otp_disabled","msg":"Signups not allowed for otp"}""")
                .build(),
        )
        val repo = createSessionManager(expectedRole = UserRole.COURIER, createUserOnOtp = false)
        val vm = AuthViewModel(repo, SavedStateHandle())

        vm.onPhoneChanged("01099999988")
        vm.onSubmitPhone()
        runCurrent()

        assertEquals(AuthStep.PHONE, vm.uiState.value.step)
        assertEquals("01099999988", vm.uiState.value.phoneInput)
        assertEquals(AuthUiError.UserNotRegistered, vm.uiState.value.error)

        val reqBody = server.takeRequest().body?.utf8().orEmpty()
        assertTrue(reqBody.contains("\"create_user\":false"))
    }

    @Test
    fun a5WrongRoleAfterVerifyReturnsToPhoneWithWrongAccountRoleErrorAndSignsOut() = runTest(testDispatcher) {
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body(
                    """
                    {
                      "access_token": "tok-wrong",
                      "refresh_token": "ref-wrong",
                      "expires_in": 3600,
                      "expires_at": 1700003600,
                      "user": { "id": "u-cust", "phone": "+201012345678" }
                    }
                    """.trimIndent(),
                )
                .build(),
        )
        server.enqueue(
            MockResponse.Builder()
                .code(200)
                .body("""{"role":"customer","name":"Customer In Courier App","city_id":null}""")
                .build(),
        )
        server.enqueue(MockResponse.Builder().code(204).build())

        val storage = FakeStorage()
        val repo = createSessionManager(expectedRole = UserRole.COURIER, createUserOnOtp = false, storage = storage)
        val vm = AuthViewModel(repo, SavedStateHandle())

        vm.onPhoneChanged("01012345678")
        vm.onSubmitPhone()
        runCurrent()

        vm.onOtpChanged("482915")
        vm.onSubmitOtp()
        advanceUntilIdle()

        assertEquals(SessionState.SignedOut, repo.sessionState.value)
        assertNull(storage.session)
        assertEquals(AuthStep.PHONE, vm.uiState.value.step)
        assertEquals(AuthUiError.WrongAccountRole, vm.uiState.value.error)
    }

    @Test
    fun a6ResendIncrementsSmsConsentRequestIdSoConsentRestarts() = runTest(testDispatcher) {
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        server.enqueue(MockResponse.Builder().code(200).body("""{}""").build())
        server.enqueue(MockResponse.Builder().code(500).body("""{}""").build())

        val baseMs = 1_700_000_000_000L
        val clock = Clock { baseMs + testScheduler.currentTime }
        val repo = createSessionManager()
        val vm = AuthViewModel(repo, SavedStateHandle(), clock = clock, resendCooldownSeconds = 5)

        assertEquals(0, vm.uiState.value.smsConsentRequestId)

        vm.onPhoneChanged("01012345678")
        vm.onSubmitPhone()
        runCurrent()
        assertEquals(1, vm.uiState.value.smsConsentRequestId)

        advanceTimeBy(5_000L)
        runCurrent()
        assertEquals(0, vm.uiState.value.resendSecondsRemaining)

        // Successful resend increments smsConsentRequestId
        vm.onResendOtp()
        runCurrent()
        assertEquals(2, vm.uiState.value.smsConsentRequestId)

        advanceTimeBy(5_000L)
        runCurrent()

        // Failed resend does NOT increment smsConsentRequestId
        vm.onResendOtp()
        runCurrent()
        assertEquals(2, vm.uiState.value.smsConsentRequestId)
    }
}
