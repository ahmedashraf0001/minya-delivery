package com.minyadelivery.feature.auth

import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.SessionState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class GoogleSignInViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    private class Repo : AuthRepository {
        var signedInToken: String? = null
        var signedInNonce: String? = null
        override val sessionState: StateFlow<SessionState> = MutableStateFlow(SessionState.SignedOut)
        override val sessionNotice: StateFlow<AuthError?> = MutableStateFlow(null)
        override fun consumeSessionNotice() = Unit
        override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
        override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> =
            Result.failure(UnsupportedOperationException())
        override suspend fun verifySessionRole() = Unit
        override suspend fun signOut() = Unit
        override suspend fun signInWithGoogle(idToken: String, rawNonce: String?): Result<AuthSession> {
            signedInToken = idToken
            signedInNonce = rawNonce
            return Result.success(AuthSession("a", "r", 1_900_000_000L, "u1", ""))
        }
    }

    @Before fun setUp() = Dispatchers.setMain(dispatcher)
    @After fun tearDown() = Dispatchers.resetMain()

    @Test
    fun noGoogleAccountSurfacesErrorInsteadOfSilentDismiss() = runTest(dispatcher) {
        val vm = GoogleSignInViewModel(Repo())
        vm.signIn { Result.failure(AuthError.NoGoogleAccount) }
        runCurrent()
        assertFalse(vm.uiState.value.busy)
        assertEquals(AuthError.NoGoogleAccount, vm.uiState.value.error)
    }

    @Test
    fun userCancellationClearsBusyWithoutBanner() = runTest(dispatcher) {
        val vm = GoogleSignInViewModel(Repo())
        vm.signIn { Result.failure(AuthError.GoogleCancelled) }
        runCurrent()
        assertFalse(vm.uiState.value.busy)
        assertNull(vm.uiState.value.error)
    }

    @Test
    fun googleTokenAndRawNonceAreForwardedToRepository() = runTest(dispatcher) {
        val repo = Repo()
        val vm = GoogleSignInViewModel(repo)
        vm.signIn { Result.success(GoogleIdResult("tok-123", "raw-nonce")) }
        runCurrent()
        assertEquals("tok-123", repo.signedInToken)
        assertEquals("raw-nonce", repo.signedInNonce)
        assertNull(vm.uiState.value.error)
    }
}
