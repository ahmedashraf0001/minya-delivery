package com.minyadelivery.courier

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.DeviceConfigurationOverride
import androidx.compose.ui.test.FontScale
import androidx.compose.ui.test.ForcedSize
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.then
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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
import java.io.File
import java.io.FileOutputStream
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

private class FakeCourierAuthRepository : AuthRepository {
    private val _sessionState = MutableStateFlow<SessionState>(SessionState.SignedOut)
    override val sessionState: StateFlow<SessionState> = _sessionState.asStateFlow()

    private val _sessionNotice = MutableStateFlow<AuthError?>(null)
    override val sessionNotice: StateFlow<AuthError?> = _sessionNotice.asStateFlow()

    override fun consumeSessionNotice() {
        _sessionNotice.value = null
    }

    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> {
        return if (canonicalPhone == "+201099999988") {
            Result.failure(AuthError.UserNotRegistered)
        } else {
            Result.success(Unit)
        }
    }

    var verifyRoleBehavior: (() -> Unit)? = null

    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> {
        return when (code) {
            "555555" -> Result.failure(AuthError.WrongAccountRole)
            "666666" -> {
                val unchecked = AuthSession(
                    accessToken = "access-courier-unchecked",
                    refreshToken = "refresh-courier-unchecked",
                    expiresAtEpochSeconds = 1_900_000_000L,
                    userId = "courier-1",
                    phone = canonicalPhone,
                    role = null,
                )
                _sessionState.value = SessionState.SignedIn(unchecked)
                Result.success(unchecked)
            }
            "482915" -> {
                val session = AuthSession(
                    accessToken = "access-courier-test",
                    refreshToken = "refresh-courier-test",
                    expiresAtEpochSeconds = 1_900_000_000L,
                    userId = "courier-1",
                    phone = canonicalPhone,
                    role = UserRole.COURIER,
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
class CourierSignInUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun courierUnknownNumberWrongRoleSignInOffShiftAndSignOutFlow() {
        val repo = FakeCourierAuthRepository()
        composeRule.setContent {
            CourierAppRoot(authRepository = repo)
        }

        // A4: Unknown number gets its own message (not registered as a courier)
        composeRule.onNodeWithTag("auth_phone_input").performTextInput("01099999988")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithText("الرقم ده مش متسجّل كمندوب").assertIsDisplayed()

        // Valid registered phone -> OTP
        composeRule.onNodeWithTag("auth_phone_input").performTextClearance()
        composeRule.onNodeWithTag("auth_phone_input").performTextInput("01123456789")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithText("اكتب كود التأكيد").assertIsDisplayed()
        composeRule.onNodeWithText("011 2345 6789").assertIsDisplayed()

        // A5: Non-courier role returns to phone step with clear wrong-role message
        composeRule.onNodeWithTag("auth_otp_input").performTextInput("555555")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("الحساب ده مش حساب مندوب").assertIsDisplayed()

        // Proceed again to OTP
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithText("اكتب كود التأكيد").assertIsDisplayed()

        // Wrong code shows error and keeps input
        composeRule.onNodeWithTag("auth_otp_input").performTextInput("999999")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithText("الكود مش صحيح").assertIsDisplayed()

        // Valid code transitions to Courier off-shift screen
        composeRule.onNodeWithTag("auth_otp_input").performTextClearance()
        composeRule.onNodeWithTag("auth_otp_input").performTextInput("482915")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithTag("courier_off_shift_root").assertIsDisplayed()
        composeRule.onNodeWithText("خارج الوردية").assertIsDisplayed()

        // Sign out returns to phone sign-in
        composeRule.onNodeWithTag("sign_out_button").performClick()
        composeRule.onNodeWithText("سجّل برقم موبايلك").assertIsDisplayed()
    }

    @Test
    fun b2CourierUncheckedSessionBlocksOffShiftRetriesOnButtonAndNetworkReturnAndSignsOutWrongRole() {
        val repo = FakeCourierAuthRepository()
        val networkReturn = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
        var verifyCalls = 0
        repo.verifyRoleBehavior = { verifyCalls += 1 }

        composeRule.setContent {
            CourierAppRoot(authRepository = repo, networkReturnFlow = networkReturn)
        }

        // Sign in with code 666666 -> OTP verified, /v1/me unreachable (role = null)
        composeRule.onNodeWithTag("auth_phone_input").performTextInput("01123456789")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithTag("auth_otp_input").performTextInput("666666")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()

        // Off-shift screen must NOT open; RoleCheckScreen is displayed with retry option
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithText("مقدرناش نتحقق من حسابك دلوقتي").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_off_shift_root").assertDoesNotExist()

        // Manual retry button triggers verifySessionRole; still unreachable -> stays on RoleCheckScreen
        val callsBeforeRetry = verifyCalls
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        assertEquals(callsBeforeRetry + 1, verifyCalls)
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_off_shift_root").assertDoesNotExist()

        // Network returns while server now resolves COURIER -> opens Off-Shift screen automatically
        repo.verifyRoleBehavior = {
            verifyCalls += 1
            repo.promoteRole(UserRole.COURIER)
        }
        composeRule.runOnIdle { networkReturn.tryEmit(Unit) }
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("courier_off_shift_root").assertIsDisplayed()

        // Sign out, repeat unchecked session, then wrong role discovered later -> signs out with notice
        composeRule.onNodeWithTag("sign_out_button").performClick()
        composeRule.onNodeWithTag("auth_phone_input").performTextInput("01123456789")
        composeRule.onNodeWithTag("auth_submit_phone").performClick()
        composeRule.onNodeWithTag("auth_otp_input").performTextInput("666666")
        composeRule.onNodeWithTag("auth_submit_otp").performClick()
        composeRule.onNodeWithTag("role_check_root").assertIsDisplayed()

        repo.verifyRoleBehavior = { repo.signOutWrongRole() }
        composeRule.onNodeWithTag("role_check_retry").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("الحساب ده مش حساب مندوب").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_off_shift_root").assertDoesNotExist()
    }

    @Test
    fun captureCourierScreenshots() {
        val shotsDir = File(
            InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
            "shots",
        ).apply { mkdirs() }

        val badge = "مشوار المندوب · منيا القمح"
        val subtitle = "هنبعتلك كود من 6 أرقام في رسالة عشان تدخل على حساب المندوب."
        val screens: List<Pair<String, Any>> = listOf(
            "courier-phone-empty" to AuthUiState(step = AuthStep.PHONE),
            "courier-otp-entry" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01123456789",
                canonicalPhone = "+201123456789",
                otpInput = "4829",
                resendSecondsRemaining = 42,
            ),
            "courier-otp-wrong" to AuthUiState(
                step = AuthStep.OTP,
                phoneInput = "01123456789",
                canonicalPhone = "+201123456789",
                otpInput = "482900",
                resendSecondsRemaining = 30,
                error = AuthUiError.InvalidOtp,
            ),
            "courier-off-shift" to CourierOffShiftUiState(formattedPhone = "011 2345 6789"),
        )

        var activePayload by mutableStateOf<Any>(screens.first().second)
        var activeMode by mutableStateOf("normal")

        composeRule.setContent {
            val content: @Composable () -> Unit = {
                MinyaTheme {
                    when (val payload = activePayload) {
                        is AuthUiState -> AuthScreenContent(
                            state = payload,
                            expectedRole = UserRole.COURIER,
                            badgeText = badge,
                            phoneSubtitle = subtitle,
                            onPhoneChanged = {},
                            onSubmitPhone = {},
                            onOtpChanged = {},
                            onSubmitOtp = {},
                            onResendOtp = {},
                            onChangePhone = {},
                        )
                        is CourierOffShiftUiState -> CourierOffShiftContent(
                            state = payload,
                            onSignOut = {},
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
