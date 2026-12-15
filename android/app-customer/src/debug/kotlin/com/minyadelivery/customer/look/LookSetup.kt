package com.minyadelivery.customer.look

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.minyadelivery.core.designsystem.components.SceneRoad
import com.minyadelivery.core.designsystem.components.ScenePinOnStreets
import com.minyadelivery.core.designsystem.components.SceneSpot
import com.minyadelivery.core.designsystem.components.SetupMessageScreen
import com.minyadelivery.core.designsystem.components.Spot
import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.PhoneCheck
import com.minyadelivery.core.domain.PhoneCheckApi
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.UserRole
import com.minyadelivery.feature.auth.GoogleIdSource
import com.minyadelivery.feature.auth.GoogleSignInScreen
import com.minyadelivery.feature.auth.GoogleSignInViewModel
import com.minyadelivery.feature.auth.PhoneConfirmScreen
import com.minyadelivery.feature.auth.PhoneConfirmViewModel
import com.minyadelivery.feature.auth.PhoneConfirmedScreen
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Debug only: the first-run setup screens with made-up data, for look.sh. */
@Composable
internal fun LookSetup(scene: String) {
    when (scene) {
        "signin", "signin_error" -> {
            val repo = remember { LookAuth(if (scene == "signin_error") AuthError.NoGoogleAccount else null) }
            GoogleSignInScreen(
                viewModel = remember { GoogleSignInViewModel(repo) },
                expectedRole = UserRole.CUSTOMER,
                badgeText = "مشوار · منيا القمح",
                title = "أي حاجة من أي محل في البلد",
                subtitle = "مندوب يشتريها ويجيبهالك لحد الباب.",
                steps = listOf(
                    "اكتب اللي عايزه" to "عيش، دوا، قطعة غيار، ورق من مصلحة.",
                    "المندوب يشتريه ويبعتلك السعر" to "لو أعلى من ميزانيتك، مش هيشتري غير لما توافق.",
                    "تدفع كاش لما يوصلك" to "وتتابعه على الخريطة لحد الباب.",
                ),
                finePrint = "من غير باسورد. بناخد اسمك وإيميلك بس.",
                idSource = GoogleIdSource { Result.failure(AuthError.GoogleCancelled) },
                privacyUrl = "https://example.invalid/privacy",
            )
        }
        "phone", "whatsapp" -> {
            val vm = remember {
                PhoneConfirmViewModel(
                    phoneCheckApi = object : PhoneCheckApi {
                        override suspend fun startPhoneCheck(phone: String) = Result.success(PhoneCheck(phone, "4821", "https://wa.me/"))
                    },
                    authRepository = LookAuth(null),
                )
            }
            if (scene == "whatsapp") {
                LaunchedEffect(Unit) {
                    vm.onPhoneChanged("01012345678")
                    vm.onSubmit()
                }
            }
            PhoneConfirmScreen(viewModel = vm, badgeText = "مشوار · منيا القمح", onSignOut = {})
        }
        "confirmed" -> PhoneConfirmedScreen(body = "المندوب هيكلمك على \u2066010 1234 5678\u2069 لما يكون في الطريق.", action = "يلا نطلب", onContinue = {})
        "notify" -> SetupMessageScreen(
            scene = {
                SceneSpot(Spot.BELL)
                SceneRoad(moving = false)
            },
            title = "نبلغك أول بأول؟",
            body = "هنبعتلك إشعار لما المندوب يقبل طلبك، ولما يوصل، ولو محتاجين منك رد.",
            action = "تمام",
            onAction = {},
            secondary = "مش دلوقتي",
        )
        else -> SetupMessageScreen(
            scene = { ScenePinOnStreets() },
            title = "نوصلك فين؟",
            body = "بنستخدم مكانك عشان نحدد عنوان التوصيل بس. مش بنتابعك وأنت مش طالب.",
            action = "استخدم مكاني",
            onAction = {},
            secondary = "هكتب العنوان بنفسي",
        )
    }
}

private class LookAuth(notice: AuthError?) : AuthRepository {
    override val sessionState: StateFlow<SessionState> = MutableStateFlow(SessionState.SignedOut)
    override val sessionNotice: StateFlow<AuthError?> = MutableStateFlow(notice)
    override fun consumeSessionNotice() = Unit
    override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
    override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> = Result.failure(AuthError.NotConfigured)
    override suspend fun verifySessionRole() = Unit
    override suspend fun signOut() = Unit
}
