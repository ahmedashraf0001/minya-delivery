package com.minyadelivery.courier

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.GoogleIdResult
import com.minyadelivery.feature.auth.GoogleIdSource
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Google tokens stand for outcomes: "wrong-role", "unchecked", anything else is a courier. */
private class FakeCourierAuthRepository : AuthRepository {
    private val _sessionState = MutableStateFlow<SessionState>(SessionState.SignedOut)
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()

    private val _sessionNotice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _sessionNotice.asStateFlow()

    var verifyRoleBehavior: (() -> Unit)? = null

    override fun consumeSessionNotice() {
        _sessionNotice.value = null
    }

    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.failure(UnsupportedOperationException())

    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> =
        Result.failure(UnsupportedOperationException())

    override suspend fun signInWithGoogle(idToken: String, rawNonce: String?): Result<AuthSession> {
        if (idToken == "wrong-role") return Result.failure(AuthError.WrongAccountRole)
        val session = AuthSession(
            accessToken = "access-$idToken",
            refreshToken = "refresh-$idToken",
            expiresAtEpochSeconds = 1_900_000_000L,
            userId = "courier-1",
            phone = "+201123456789",
            role = if (idToken == "unchecked") null else UserRole.COURIER,
        )
        _sessionState.value = SessionState.SignedIn(session)
        return Result.success(session)
    }

    override suspend fun verifySessionRole() {
        verifyRoleBehavior?.invoke()
    }

    fun promoteRole(role: UserRole) {
        val current = (_sessionState.value as? SessionState.SignedIn)?.session ?: return
        _sessionState.value = SessionState.SignedIn(current.copy(role = role))
    }

    fun signOutWrongRole() {
        _sessionNotice.value = AuthError.WrongAccountRole
        _sessionState.value = SessionState.SignedOut
    }

    override suspend fun signOut() {
        _sessionState.value = SessionState.SignedOut
    }
}

@RunWith(AndroidJUnit4::class)
class CourierSignInUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var nextToken = "courier"
    private val googleIdSource = GoogleIdSource { Result.success(GoogleIdResult(nextToken, "nonce")) }

    private fun signInWith(token: String) {
        nextToken = token
        composeRule.onNodeWithTag("auth_google_button").performClick()
        composeRule.waitForIdle()
    }

    @Test
    fun courierWrongRoleSignInOffShiftAndSignOutFlow() {
        val repo = FakeCourierAuthRepository()
        composeRule.setContent { CourierAppRoot(authRepository = repo, googleIdSource = googleIdSource) }

        // A Google account the office has not made a courier: told what to do.
        signInWith("wrong-role")
        composeRule.onNodeWithText("الحساب ده مش حساب مندوب").assertIsDisplayed()

        signInWith("courier")
        composeRule.onNodeWithTag("courier_off_shift_root").assertIsDisplayed()
        composeRule.onNodeWithText("خارج الوردية").assertIsDisplayed()

        composeRule.onNodeWithTag("sign_out_button").performClick()
        composeRule.onNodeWithTag("auth_google_button").assertIsDisplayed()
    }

    @Test
    fun b2CourierUncheckedSessionBlocksOffShiftRetriesOnButtonAndNetworkReturnAndSignsOutWrongRole() {
        val repo = FakeCourierAuthRepository()
        val networkReturn = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        var verifyCalls = 0
        repo.verifyRoleBehavior = { verifyCalls += 1 }

        composeRule.setContent {
            CourierAppRoot(authRepository = repo, networkReturnFlow = networkReturn, googleIdSource = googleIdSource)
        }

        signInWith("unchecked")
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithText("مقدرناش نتحقق من حسابك دلوقتي").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_off_shift_root").assertDoesNotExist()

        val callsBeforeRetry = verifyCalls
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        assertEquals(callsBeforeRetry + 1, verifyCalls)
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()

        repo.verifyRoleBehavior = {
            verifyCalls += 1
            repo.promoteRole(UserRole.COURIER)
        }
        composeRule.runOnIdle { networkReturn.tryEmit(Unit) }
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("courier_off_shift_root").assertIsDisplayed()

        composeRule.onNodeWithTag("sign_out_button").performClick()
        signInWith("unchecked")
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        repo.verifyRoleBehavior = { repo.signOutWrongRole() }
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("الحساب ده مش حساب مندوب").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_off_shift_root").assertDoesNotExist()
    }
}
