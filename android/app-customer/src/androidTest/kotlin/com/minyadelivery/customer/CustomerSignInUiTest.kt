package com.minyadelivery.customer

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.DeviceConfigurationOverride
import androidx.compose.ui.test.FontScale
import androidx.compose.ui.test.ForcedSize
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onChild
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.then
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.espresso.Espresso
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.minyadelivery.core.data.EncryptedSessionStorage
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.AuthScreenContent
import com.minyadelivery.feature.auth.AuthStep
import com.minyadelivery.feature.auth.AuthUiError
import com.minyadelivery.feature.auth.AuthUiState
import com.minyadelivery.feature.auth.SmsUserConsentEffect
import com.minyadelivery.feature.order.CustomerOrderHomeContent
import com.minyadelivery.feature.order.CustomerOrderHomeUiState
import java.io.File
import java.io.FileOutputStream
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

private class FakeCustomerAuthRepository : AuthRepository {
    private val _sessionState = MutableStateFlow<SessionState>(SessionState.SignedOut)
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()

    private val _sessionNotice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _sessionNotice.asStateFlow()

    override fun consumeSessionNotice() {
        _sessionNotice.value = null
    }

    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)

    var verifyRoleBehavior: (() -> Unit)? = null

    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> {
        return when (code) {
            "111111" -> Result.failure(AuthError.InvalidOtp)
            "222222" -> Result.failure(AuthError.ExpiredOtp)
            "333333" -> Result.failure(AuthError.TooManyAttempts(42))
            "444444" -> Result.failure(AuthError.Offline)
            "555555" -> Result.failure(AuthError.WrongAccountRole)
            "666666" -> {
                val unchecked = AuthSession(
                    accessToken = "access-customer-unchecked",
                    refreshToken = "refresh-customer-unchecked",
                    expiresAtEpochSeconds = 1_900_000_000L,
                    userId = "customer-1",
                    phone = canonicalPhone,
                    role = null,
                )
                _sessionState.value = SessionState.SignedIn(unchecked)
                Result.success(unchecked)
            }
            "482915" -> {
                val session = AuthSession(
                    accessToken = "access-customer-test",
                    refreshToken = "refresh-customer-test",
                    expiresAtEpochSeconds = 1_900_000_000L,
                    userId = "customer-1",
                    phone = canonicalPhone,
                    role = UserRole.CUSTOMER,
                )
                _sessionState.value = SessionState.SignedIn(session)
                Result.success(session)
            }
            else -> Result.failure(AuthError.InvalidOtp)
        }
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
class CustomerSignInUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    /** Closes the keyboard first: a tap while it slides away lands on the wrong place. */
    private fun typeInto(tag: String, text: String) {
        composeRule.onNodeWithTag(tag).performTextInput(text)
        Espresso.closeSoftKeyboard()
        composeRule.waitForIdle()
    }

    @Test
    fun customerFullSignInErrorStatesHomeAndSignOutFlow() {
        val repo = FakeCustomerAuthRepository()
        val orderApi = FakeOrderApi()
        val draftStore = InMemoryOrderDraftStore()
        composeRule.setContent {
            CustomerAppRoot(
                authRepository = repo,
                orderApi = orderApi,
                orderLive = silentLive,
                town = testTown(),
                draftStore = draftStore,
            )
        }

        // Invalid phone keeps input and displays error
        typeInto("auth_phone_input", "01312345678")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithText("رقم الموبايل مش صح").assertIsDisplayed()

        // Valid Egyptian phone proceeds to OTP
        composeRule.onNodeWithTag("auth_phone_input").performTextClearance()
        typeInto("auth_phone_input", "01012345678")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithText("اكتب كود التأكيد").assertIsDisplayed()
        composeRule.onNodeWithText("010 1234 5678").assertIsDisplayed()

        // Wrong code
        typeInto("auth_otp_input", "111111")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("الكود مش صحيح").assertIsDisplayed()

        // Expired code
        composeRule.onNodeWithTag("auth_otp_input").performTextClearance()
        typeInto("auth_otp_input", "222222")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("صلاحية الكود خلصت").assertIsDisplayed()

        // Too many tries
        composeRule.onNodeWithTag("auth_otp_input").performTextClearance()
        typeInto("auth_otp_input", "333333")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("حاولت كتير في وقت قصير").assertIsDisplayed()

        // Offline
        composeRule.onNodeWithTag("auth_otp_input").performTextClearance()
        typeInto("auth_otp_input", "444444")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("مفيش اتصال بالإنترنت").assertIsDisplayed()

        // Valid code transitions to Customer Home
        composeRule.onNodeWithTag("auth_otp_input").performTextClearance()
        typeInto("auth_otp_input", "482915")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithTag("customer_home_root").assertIsDisplayed()
        composeRule.onNodeWithText("عايز نجيبلك\nإيه؟").assertIsDisplayed()

        // Sign out returns to phone sign-in
        composeRule.onNodeWithTag("home_account_button").performScrollTo().performClick()
        composeRule.waitUntil(5_000) { composeRule.onAllNodesWithTag("sign_out_button").fetchSemanticsNodes().isNotEmpty() }
        composeRule.onNodeWithTag("sign_out_button").performScrollTo().performClick()
        composeRule.onNodeWithText("سجّل برقم موبايلك").assertIsDisplayed()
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
            )
        }

        // Sign in with code 666666 -> OTP verified, /v1/me unreachable (role = null)
        typeInto("auth_phone_input", "01012345678")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        typeInto("auth_otp_input", "666666")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()

        // Home must NOT open; RoleCheckScreen is displayed with retry option
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithText("مقدرناش نتحقق من حسابك دلوقتي").assertIsDisplayed()
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()

        // Manual retry button triggers verifySessionRole; still unreachable -> stays on RoleCheckScreen
        val callsBeforeRetry = verifyCalls
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        assertEquals(callsBeforeRetry + 1, verifyCalls)
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()

        // Network returns while server now resolves CUSTOMER -> opens Customer Home automatically
        repo.verifyRoleBehavior = {
            verifyCalls += 1
            repo.promoteRole(UserRole.CUSTOMER)
        }
        composeRule.runOnIdle { networkReturn.tryEmit(Unit) }
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("customer_home_root").assertIsDisplayed()

        // Sign out, repeat unchecked session, then wrong role discovered later -> signs out with notice
        composeRule.onNodeWithTag("home_account_button").performScrollTo().performClick()
        composeRule.waitUntil(5_000) { composeRule.onAllNodesWithTag("sign_out_button").fetchSemanticsNodes().isNotEmpty() }
        composeRule.onNodeWithTag("sign_out_button").performScrollTo().performClick()
        typeInto("auth_phone_input", "01012345678")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        typeInto("auth_otp_input", "666666")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()

        repo.verifyRoleBehavior = { repo.signOutWrongRole() }
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("الحساب ده مش حساب عميل").assertIsDisplayed()
        composeRule.onNodeWithTag("customer_home_root").assertDoesNotExist()
    }

    @Test
    fun a9OtpCodeReadsLeftToRight482900InRtlScreen() {
        composeRule.setContent {
            MinyaTheme {
                AuthScreenContent(
                    state = AuthUiState(
                        step = AuthStep.OTP,
                        phoneInput = "01012345678",
                        canonicalPhone = "+201012345678",
                        otpInput = "482900",
                        resendSecondsRemaining = 30,
                    ),
                    expectedRole = UserRole.CUSTOMER,
                    badgeText = "مشوار · منيا القمح",
                    phoneSubtitle = "",
                    onPhoneChanged = {},
                    onSubmitPhone = {},
                    onOtpChanged = {},
                    onSubmitOtp = {},
                    onResendOtp = {},
                    onChangePhone = {},
                )
            }
        }

        val expectedDigits = listOf("4", "8", "2", "9", "0", "0")
        val leftCoords = expectedDigits.indices.map { i ->
            val node = composeRule.onNodeWithTag("otp_cell_$i", useUnmergedTree = true)
            node.assertIsDisplayed()
            node.onChild().assertTextEquals(expectedDigits[i])
            node.getUnclippedBoundsInRoot().left
        }

        for (i in 0 until leftCoords.lastIndex) {
            assertTrue(
                "OTP cell $i (${expectedDigits[i]} at ${leftCoords[i]}) must be left of cell ${i + 1} (${expectedDigits[i + 1]} at ${leftCoords[i + 1]})",
                leftCoords[i] < leftCoords[i + 1],
            )
        }
    }

    @Test
    fun a6SmsUserConsentEffectRestartsAfterEachResend() {
        var requestKey by mutableIntStateOf(1)
        var consentStartCount = 0

        composeRule.setContent {
            SmsUserConsentEffect(
                enabled = true,
                requestKey = requestKey,
                onSmsReceived = {},
                startConsent = { consentStartCount += 1 },
            )
        }

        composeRule.waitForIdle()
        assertEquals(1, consentStartCount)

        composeRule.runOnIdle { requestKey = 2 }
        composeRule.waitForIdle()
        assertEquals(2, consentStartCount)

        composeRule.runOnIdle { requestKey = 3 }
        composeRule.waitForIdle()
        assertEquals(3, consentStartCount)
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

    @Test
    fun captureCustomerScreenshots() {
        val shotsDir = File(
            InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
            "shots",
        ).apply { mkdirs() }

        val badge = "مشوار · منيا القمح"
        val subtitle = "هنبعتلك كود من 6 أرقام في رسالة عشان تتابع طلباتك."
        val screens: List<Pair<String, Any>> = listOf(
            "customer-phone-empty" to AuthUiState(step = AuthStep.PHONE),
            "customer-phone-error" to AuthUiState(
                step = AuthStep.PHONE,
                phoneInput = "01312345678",
                error = AuthUiError.InvalidPhone,
            ),
            "customer-phone-offline" to AuthUiState(
                step = AuthStep.PHONE,
                phoneInput = "01012345678",
                error = AuthUiError.Offline,
            ),
            "customer-otp-entry" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01012345678",
                canonicalPhone = "+201012345678",
                otpInput = "4829",
                resendSecondsRemaining = 42,
            ),
            "customer-otp-wrong" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01012345678",
                canonicalPhone = "+201012345678",
                otpInput = "482900",
                resendSecondsRemaining = 35,
                error = AuthUiError.InvalidOtp,
            ),
            "customer-otp-expired" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01012345678",
                canonicalPhone = "+201012345678",
                otpInput = "482900",
                resendSecondsRemaining = 0,
                error = AuthUiError.ExpiredOtp,
            ),
            "customer-otp-rate-limit" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01012345678",
                canonicalPhone = "+201012345678",
                otpInput = "482900",
                resendSecondsRemaining = 45,
                error = AuthUiError.TooManyAttempts(45),
            ),
            "customer-otp-offline" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01012345678",
                canonicalPhone = "+201012345678",
                otpInput = "482900",
                resendSecondsRemaining = 20,
                error = AuthUiError.Offline,
            ),
            "customer-home" to CustomerOrderHomeUiState(
                currentAddress = sampleAddresses().first(),
                lastFinishedOrder = sampleOrders().first(),
                isLoading = false,
            ),
        )

        var activePayload by mutableStateOf<Any>(screens.first().second)
        var activeMode by mutableStateOf("normal")

        composeRule.setContent {
            val content: @Composable () -> Unit = {
                MinyaTheme {
                    when (val payload = activePayload) {
                        is AuthUiState -> AuthScreenContent(
                            state = payload,
                            expectedRole = UserRole.CUSTOMER,
                            badgeText = badge,
                            phoneSubtitle = subtitle,
                            onPhoneChanged = {},
                            onSubmitPhone = {},
                            onOtpChanged = {},
                            onSubmitOtp = {},
                            onResendOtp = {},
                            onChangePhone = {},
                        )
                        is CustomerOrderHomeUiState -> CustomerOrderHomeContent(
                            state = payload,
                            onWriteOrder = {},
                            onSelectCategory = {},
                            onOpenAddressPicker = {},
                            onOpenMyOrders = {},
                            onOpenOrderDetail = {},
                            onOrderAgain = {},
                            onRetry = {},
                            onOpenAccount = {},
                        )
                    }
                }
            }

            when (activeMode) {
                "360dp" -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 740.dp)) then
                        DeviceConfigurationOverride.FontScale(1.0f),
                ) { content() }
                "largest" -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 740.dp)) then
                        DeviceConfigurationOverride.FontScale(2.0f),
                ) { content() }
                else -> DeviceConfigurationOverride(
                    DeviceConfigurationOverride.FontScale(1.0f),
                ) { content() }
            }
        }

        val modes = listOf("normal", "360dp", "largest")
        for (mode in modes) {
            for ((name, payload) in screens) {
                composeRule.runOnIdle {
                    activeMode = mode
                    activePayload = payload
                }
                composeRule.waitForIdle()
                val bitmap = composeRule.onRoot().captureToImage().asAndroidBitmap()
                val outFile = File(shotsDir, "${name}_${mode}.png")
                FileOutputStream(outFile).use { out ->
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
                }
                assertTrue("Expected non-empty screenshot ${outFile.name}", outFile.length() > 0L)
            }
        }

        val uiAuto = InstrumentationRegistry.getInstrumentation().uiAutomation
        uiAuto.executeShellCommand("mkdir -p /data/local/tmp/minya-shots").use { pfd ->
            android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
        }
        for (file in shotsDir.listFiles().orEmpty()) {
            uiAuto.executeShellCommand("cp ${file.absolutePath} /data/local/tmp/minya-shots/${file.name}").use { pfd ->
                android.os.ParcelFileDescriptor.AutoCloseInputStream(pfd).readBytes()
            }
        }
    }
}
