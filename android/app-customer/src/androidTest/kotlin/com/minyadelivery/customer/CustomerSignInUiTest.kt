package com.minyadelivery.customer

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.espresso.Espresso
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.PhoneCheck
import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.GoogleIdResult
import com.minyadelivery.feature.auth.GoogleIdSource
import java.io.File
import java.security.KeyStore
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Google tokens stand for outcomes: "offline", "wrong-role", "unchecked", "new" (no phone yet), "known" (phone). */
private class FakeCustomerAuthRepository : AuthRepository {
    private val _sessionState = MutableStateFlow<SessionState>(SessionState.SignedOut)
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()

    private val _sessionNotice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _sessionNotice.asStateFlow()

    var verifyRoleBehavior: (() -> Unit)? = null

    /** What the server says once the WhatsApp message has arrived. */
    var confirmedPhone: String? = null

    override fun consumeSessionNotice() {
        _sessionNotice.value = null
    }

    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.failure(UnsupportedOperationException())

    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> =
        Result.failure(UnsupportedOperationException())

    override suspend fun signInWithGoogle(idToken: String, rawNonce: String?): Result<AuthSession> {
        fun session(role: UserRole?, phone: String) = AuthSession(
            accessToken = "access-$idToken",
            refreshToken = "refresh-$idToken",
            expiresAtEpochSeconds = 1_900_000_000L,
            userId = "customer-1",
            phone = phone,
            role = role,
        )
        val result = when (idToken) {
            "offline" -> return Result.failure(AuthError.Offline)
            "wrong-role" -> return Result.failure(AuthError.WrongAccountRole)
            "unchecked" -> session(null, "")
            "new" -> session(UserRole.CUSTOMER, "")
            else -> session(UserRole.CUSTOMER, "+201012345678")
        }
        _sessionState.value = SessionState.SignedIn(result)
        return Result.success(result)
    }

    override suspend fun refreshConfirmedPhone(): Result<String?> {
        val phone = confirmedPhone ?: return Result.success(null)
        val current = (_sessionState.value as? SessionState.SignedIn)?.session ?: return Result.success(null)
        _sessionState.value = SessionState.SignedIn(current.copy(phone = phone))
        return Result.success(phone)
    }

    override suspend fun verifySessionRole() {
        verifyRoleBehavior?.invoke()
    }

    fun promoteRole(role: UserRole) {
        val current = (_sessionState.value as? SessionState.SignedIn)?.session ?: return
        _sessionState.value = SessionState.SignedIn(current.copy(role = role, phone = "+201012345678"))
    }

    fun signOutWrongRole() {
        _sessionNotice.value = AuthError.WrongAccountRole
        _sessionState.value = SessionState.SignedOut
    }

    override suspend fun signOut() {
        _sessionState.value = SessionState.SignedOut
    }
}

private class FakePhoneCheckApi : PhoneCheckApi {
    override suspend fun startPhoneCheck(phone: String): Result<PhoneCheck> =
        if (phone == "+201099999999") {
            Result.failure(ApiError.RateLimited(null))
        } else {
            Result.success(PhoneCheck(phone, "482915", "https://wa.me/201000000099?text=482915"))
        }
}

@RunWith(AndroidJUnit4::class)
class CustomerSignInUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var nextToken = "known"
    private val googleIdSource = GoogleIdSource { Result.success(GoogleIdResult(nextToken, "nonce")) }

    private fun signInWith(token: String) {
        nextToken = token
        composeRule.onNodeWithTag("auth_google_button").performClick()
        composeRule.waitForIdle()
    }

    private fun waitForTag(tag: String) {
        composeRule.waitUntil(5_000) { composeRule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun signOutFromHome() {
        composeRule.onNodeWithTag("home_account_button").performScrollTo().performClick()
        waitForTag("sign_out_button")
        composeRule.onNodeWithTag("sign_out_button").performScrollTo().performClick()
        waitForTag("auth_google_button")
    }

    @Test
    fun googleSignInErrorsPhoneConfirmationHomeAndSignOut() {
        val repo = FakeCustomerAuthRepository()
        composeRule.setContent {
            CustomerAppRoot(
                authRepository = repo,
                orderApi = FakeOrderApi(),
                orderLive = silentLive,
                town = testTown(),
                draftStore = InMemoryOrderDraftStore(),
                phoneCheckApi = FakePhoneCheckApi(),
                googleIdSource = googleIdSource,
            )
        }

        signInWith("offline")
        composeRule.onNodeWithText("مفيش اتصال بالإنترنت").assertIsDisplayed()
        signInWith("wrong-role")
        composeRule.onNodeWithText("الحساب ده مش حساب عميل").assertIsDisplayed()

        // A new Google account must confirm its number before anything else.
        signInWith("new")
        waitForTag("phone_confirm")
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()
        composeRule.onNodeWithTag("phone_input").performTextInput("01312345678")
        Espresso.closeSoftKeyboard()
        composeRule.onNodeWithTag("phone_submit").performClick()
        composeRule.onNodeWithTag("phone_error").assertIsDisplayed()
        composeRule.onNodeWithTag("phone_input").assertIsDisplayed()
    }

    @Test
    fun whatsappConfirmationOpensHome() {
        val repo = FakeCustomerAuthRepository()
        composeRule.setContent {
            CustomerAppRoot(
                authRepository = repo,
                orderApi = FakeOrderApi(),
                orderLive = silentLive,
                town = testTown(),
                draftStore = InMemoryOrderDraftStore(),
                phoneCheckApi = FakePhoneCheckApi(),
                googleIdSource = googleIdSource,
            )
        }
        signInWith("new")
        waitForTag("phone_input")
        composeRule.onNodeWithTag("phone_input").performTextInput("01012345678")
        Espresso.closeSoftKeyboard()
        composeRule.onNodeWithTag("phone_submit").performClick()
        waitForTag("phone_code")
        composeRule.onNodeWithText("الكود 482915").assertIsDisplayed()
        composeRule.onNodeWithTag("phone_open_whatsapp").assertIsDisplayed()

        // The message arrives on the server: the screen notices by itself and home opens.
        repo.confirmedPhone = "+201012345678"
        composeRule.waitUntil(10_000) { composeRule.onAllNodesWithTag("customer_home_root").fetchSemanticsNodes().isNotEmpty() }

        signOutFromHome()
        signInWith("known")
        waitForTag("customer_home_root")
    }

    @Test
    fun b2CustomerUncheckedSessionBlocksHomeRetriesOnButtonAndNetworkReturnAndSignsOutWrongRole() {
        val repo = FakeCustomerAuthRepository()
        val networkReturn = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        var verifyCalls = 0
        repo.verifyRoleBehavior = { verifyCalls += 1 }

        composeRule.setContent {
            CustomerAppRoot(
                authRepository = repo,
                orderApi = FakeOrderApi(),
                orderLive = silentLive,
                town = testTown(),
                draftStore = InMemoryOrderDraftStore(),
                networkReturnFlow = networkReturn,
                phoneCheckApi = FakePhoneCheckApi(),
                googleIdSource = googleIdSource,
            )
        }

        // Google worked but /v1/me could not be reached: role unknown, home stays closed.
        signInWith("unchecked")
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithText("مقدرناش نتحقق من حسابك دلوقتي").assertIsDisplayed()
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()

        val callsBeforeRetry = verifyCalls
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        assertEquals(callsBeforeRetry + 1, verifyCalls)
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()

        repo.verifyRoleBehavior = {
            verifyCalls += 1
            repo.promoteRole(UserRole.CUSTOMER)
        }
        composeRule.runOnIdle { networkReturn.tryEmit(Unit) }
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("customer_home_root").assertIsDisplayed()

        signOutFromHome()
        signInWith("unchecked")
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        repo.verifyRoleBehavior = { repo.signOutWrongRole() }
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("الحساب ده مش حساب عميل").assertIsDisplayed()
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()
    }

    @Test
    fun a3AndA5KeystoreEncryptsSessionWithRoleReplacesAtomicallyAndRecoversFromKeyDeletion() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val keyAlias = "test_customer_session_key_v2"
        val storage = EncryptedSessionStorage(context, keyAlias = keyAlias)
        storage.clear()

        val original = AuthSession(
            accessToken = "secret-access-token-xyz",
            refreshToken = "secret-refresh-token-abc",
            expiresAtEpochSeconds = 1_900_000_000L,
            userId = "user-42",
            phone = "+201012345678",
            role = UserRole.CUSTOMER,
        )
        storage.save(original)

        val rawFile = File(context.noBackupFilesDir, "minya_session.enc")
        val tmpFile = File(context.noBackupFilesDir, "minya_session.enc.tmp")
        assertTrue("Encrypted session file should live in noBackupFilesDir", rawFile.exists())
        assertFalse("Atomic replace must not leave .tmp behind", tmpFile.exists())
        val rawText = rawFile.readBytes().decodeToString()
        assertFalse("Access token must be encrypted at rest", rawText.contains(original.accessToken))
        assertFalse("Refresh token must be encrypted at rest", rawText.contains(original.refreshToken))

        assertEquals(original, storage.load())

        // Atomic update with new tokens
        val updated = original.copy(accessToken = "updated-access-token", role = UserRole.CUSTOMER)
        storage.save(updated)
        assertFalse(tmpFile.exists())
        assertEquals(updated, storage.load())

        // Corrupt ciphertext -> load returns null and deletes corrupt file
        val bytes = rawFile.readBytes()
        bytes[bytes.lastIndex] = (bytes[bytes.lastIndex].toInt() xor 0xFF).toByte()
        rawFile.writeBytes(bytes)
        assertNull(storage.load())
        assertFalse("Corrupt ciphertext must be deleted on load", rawFile.exists())

        // Save again, delete Keystore key directly -> load detects missing key and deletes undecryptable file, next save regenerates key
        storage.save(updated)
        assertTrue(rawFile.exists())
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        ks.deleteEntry(keyAlias)
        assertNull(storage.load())
        assertFalse("File whose Keystore key was deleted must be cleared", rawFile.exists())

        storage.save(updated)
        assertEquals(updated, storage.load())

        storage.clear()
        assertFalse(rawFile.exists())
        assertNull(storage.load())
    }

}
