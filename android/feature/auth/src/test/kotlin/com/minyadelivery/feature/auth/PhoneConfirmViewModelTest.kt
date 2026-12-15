package com.minyadelivery.feature.auth

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.PhoneCheck
import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.SessionState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PhoneConfirmViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    private class Repo : AuthRepository {
        var refreshCalls = 0
        var confirmedPhone: String? = null
        override val sessionState: StateFlow<SessionState> = MutableStateFlow(SessionState.SignedOut)
        override val sessionNotice: StateFlow<AuthError?> = MutableStateFlow(null)
        override fun consumeSessionNotice() = Unit
        override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
        override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> =
            Result.failure(IllegalStateException())
        override suspend fun verifySessionRole() = Unit
        override suspend fun signOut() = Unit
        override suspend fun refreshConfirmedPhone(): Result<String?> {
            refreshCalls += 1
            return Result.success(confirmedPhone)
        }
    }

    private class Api(val result: Result<PhoneCheck>) : PhoneCheckApi {
        var asked: String? = null
        override suspend fun startPhoneCheck(phone: String): Result<PhoneCheck> {
            asked = phone
            return result
        }
    }

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    @Test
    fun invalidNumberNeverReachesTheServer() = runTest(dispatcher) {
        val api = Api(Result.failure(IllegalStateException()))
        val vm = PhoneConfirmViewModel(api, Repo())
        vm.onPhoneChanged("01312345678")
        vm.onSubmit()
        runCurrent()
        assertEquals(PhoneCheckError.INVALID_PHONE, vm.uiState.value.error)
        assertNull(api.asked)
    }

    @Test
    fun codeShownThenPollsOnlyWhileVisible() = runTest(dispatcher) {
        val repo = Repo()
        val api = Api(Result.success(PhoneCheck("+201012345678", "482915", "https://wa.me/1")))
        val vm = PhoneConfirmViewModel(api, repo, pollMs = 1_000)
        vm.onPhoneChanged("010 1234 5678")
        vm.onSubmit()
        runCurrent()
        assertEquals("+201012345678", api.asked)
        assertEquals("482915", vm.uiState.value.check?.code)

        vm.setVisible(true)
        runCurrent()
        advanceTimeBy(3_100)
        val seen = repo.refreshCalls
        assertTrue("polled while visible: $seen", seen >= 3)
        vm.setVisible(false)
        advanceTimeBy(5_000)
        assertEquals(seen, repo.refreshCalls)
    }

    @Test
    fun noPollingBeforeACodeExists() = runTest(dispatcher) {
        val repo = Repo()
        val vm = PhoneConfirmViewModel(Api(Result.failure(IllegalStateException())), repo, pollMs = 1_000)
        vm.setVisible(true)
        advanceTimeBy(3_100)
        vm.setVisible(false)
        assertEquals(0, repo.refreshCalls)
    }

    @Test
    fun tooManyCodesSaysSo() = runTest(dispatcher) {
        val vm = PhoneConfirmViewModel(Api(Result.failure(ApiError.RateLimited(null))), Repo())
        vm.onPhoneChanged("01012345678")
        vm.onSubmit()
        runCurrent()
        assertEquals(PhoneCheckError.TOO_MANY, vm.uiState.value.error)
    }

    @Test
    fun pollsBrieflyAfterOpeningWhatsAppAndNotifiesWhenConfirmedAway() = runTest(dispatcher) {
        val repo = Repo()
        var notified = 0
        val vm = PhoneConfirmViewModel(
            phoneCheckApi = Api(Result.success(PhoneCheck("+201012345678", "482915", "https://wa.me/1"))),
            authRepository = repo,
            pollMs = 1_000,
            awayPollWindowMs = 5_000,
            onConfirmedAway = { notified += 1 },
        )
        vm.onPhoneChanged("010 1234 5678")
        vm.onSubmit()
        runCurrent()

        vm.setVisible(true)
        runCurrent()
        vm.onOpenedWhatsApp()
        vm.setVisible(false)
        advanceTimeBy(1_500)
        assertTrue(repo.refreshCalls >= 2)
        assertEquals(0, notified)

        repo.confirmedPhone = "+201012345678"
        advanceTimeBy(1_100)
        assertEquals(1, notified)
        val afterConfirm = repo.refreshCalls
        advanceTimeBy(5_000)
        assertEquals(afterConfirm, repo.refreshCalls)
    }

    @Test
    fun stopsAwayPollingAfterBudgetExpires() = runTest(dispatcher) {
        val repo = Repo()
        var notified = 0
        val vm = PhoneConfirmViewModel(
            phoneCheckApi = Api(Result.success(PhoneCheck("+201012345678", "482915", "https://wa.me/1"))),
            authRepository = repo,
            pollMs = 1_000,
            awayPollWindowMs = 3_000,
            onConfirmedAway = { notified += 1 },
        )
        vm.onPhoneChanged("010 1234 5678")
        vm.onSubmit()
        runCurrent()

        vm.onOpenedWhatsApp()
        vm.setVisible(false)
        advanceTimeBy(4_500)
        val callsAtExpiry = repo.refreshCalls
        assertEquals(3, callsAtExpiry)
        advanceTimeBy(5_000)
        assertEquals(callsAtExpiry, repo.refreshCalls)
        assertEquals(0, notified)
    }
}
