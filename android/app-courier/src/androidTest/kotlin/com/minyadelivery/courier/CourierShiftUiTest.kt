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
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.then
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierOffer
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierShift
import com.minyadelivery.core.domain.courier.CourierSteps
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.TrackingLink
import java.io.File
import java.io.FileOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CourierShiftUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val shift = CourierShift("s1", "c1", "2026-12-12T08:00:00Z")
    private val shop = GeoPoint(30.5135, 31.3478)
    private val home = GeoPoint(30.5105, 31.3441)

    private fun offer(expiresAtMs: Long?) = CourierOffer(
        orderId = "o1", version = 4, expiresAtMs = expiresAtMs, zoneName = "وسط البلد", addressStreet = "شارع الجيش",
        requestText = "2 كيلو طماطم وكيس عيش", purchasePlaceText = "سوق الخضار", purchasePoint = shop, tripDistanceM = 1_200,
        budgetPiastres = 15_000, deliveryFeePiastres = 2_000, paymentMethod = PaymentMethod.CASH,
        allowedActions = listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER),
    )

    private fun order(state: OrderState, vararg actions: CourierAction, quoted: Long? = null, due: Long? = null) = CourierOrder(
        id = "o1", cityId = "c1", state = state, version = 7,
        customerName = "منى أحمد", customerPhone = "+201001234567",
        zoneName = "وسط البلد", addressStreet = "شارع الجيش", addressLandmark = "جنب الصيدلية", addressPoint = home,
        requestText = "2 كيلو طماطم وكيس عيش", purchasePlaceText = "سوق الخضار", purchasePoint = shop,
        budgetPiastres = 15_000, deliveryFeePiastres = 2_000, quotedPricePiastres = quoted, approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID,
        amountDuePiastres = due, collectedPiastres = null, allowedActions = actions.toList(),
    )

    private fun stateFor(order: CourierOrder, input: CourierStepInput = CourierStepInput(), problem: CourierProblem? = null) =
        CourierHomeUiState(
            work = CourierWorkState(
                phase = CourierPhase.ON_SHIFT,
                shift = shift,
                order = order,
                link = TrackingLink.LIVE,
                problem = problem,
                fixes = listOf(CourierFix(1_000, GeoPoint(30.5122, 31.3460), 45, 4.0, 6)),
                fixesVersion = 1,
            ),
            step = CourierSteps.of(order),
            input = input,
        )

    @Composable
    private fun orderScreen(state: CourierHomeUiState, showMap: Boolean = false, onPrimary: () -> Unit = {}) {
        CourierOrderContent(
            state = state,
            onPrimary = onPrimary,
            onResendPrice = {},
            onPriceChange = {},
            onTakePhoto = {},
            onCall = {},
            onDismissProblem = {},
            showMap = showMap,
        )
    }

    @Test
    fun anOfferShowsDistanceNotEarningsAndAccepts() {
        var accepted = 0
        composeRule.setContent {
            MinyaTheme {
                CourierOfferContent(
                    offer = offer(expiresAtMs = System.currentTimeMillis() + 40_000),
                    busy = false,
                    problem = null,
                    onAccept = { accepted++ },
                    onDecline = {},
                    onExpired = {},
                    onDismissProblem = {},
                )
            }
        }
        composeRule.onNodeWithTag("courier_offer_distance").assertIsDisplayed()
        composeRule.onNodeWithText("1.2 كم").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_offer_countdown").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_offer_details_toggle").performClick()
        composeRule.onNodeWithTag("courier_offer_details").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_offer_accept").assertIsEnabled().performClick()
        composeRule.runOnIdle { assertEquals(1, accepted) }
    }

    @Test
    fun anExpiredOfferCannotBeAccepted() {
        var expired = 0
        composeRule.setContent {
            MinyaTheme {
                CourierOfferContent(
                    offer = offer(expiresAtMs = System.currentTimeMillis() - 1_000),
                    busy = false,
                    problem = null,
                    onAccept = {},
                    onDecline = {},
                    onExpired = { expired++ },
                    onDismissProblem = {},
                )
            }
        }
        composeRule.onNodeWithTag("courier_offer_accept").assertIsNotEnabled()
        composeRule.waitUntil(2_000) { expired > 0 }
    }

    @Test
    fun priceStepNeedsAPriceAndBuyingNeedsAReceipt() {
        var state by mutableStateOf(stateFor(order(OrderState.AT_SOURCE, CourierAction.ENTER_PRICE)))
        composeRule.setContent { MinyaTheme { orderScreen(state) } }
        composeRule.onNodeWithTag("courier_step_primary").assertIsNotEnabled()
        composeRule.runOnIdle { state = state.copy(input = CourierStepInput(priceText = "180")) }
        composeRule.onNodeWithTag("courier_step_primary").assertIsEnabled()
        composeRule.onNodeWithTag("courier_price_over_budget").assertIsDisplayed()

        composeRule.runOnIdle {
            state = stateFor(order(OrderState.PRICE_PENDING, CourierAction.ENTER_PRICE, quoted = 18_000))
        }
        composeRule.onNodeWithTag("courier_wait_approval").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_step_primary").assertDoesNotExist()

        composeRule.runOnIdle {
            state = stateFor(order(OrderState.PRICE_PENDING, CourierAction.MARK_PURCHASED, quoted = 12_000))
        }
        composeRule.onNodeWithTag("courier_step_primary").assertIsNotEnabled()
        composeRule.runOnIdle {
            state = state.copy(input = CourierStepInput(receiptPhoto = CourierPhoto("r", ByteArray(4))))
        }
        composeRule.onNodeWithTag("courier_step_primary").assertIsEnabled()
    }

    @Test
    fun handOverShowsTheServersAmount() {
        composeRule.setContent {
            MinyaTheme { orderScreen(stateFor(order(OrderState.ARRIVED, CourierAction.MARK_DELIVERED, quoted = 12_000, due = 14_000))) }
        }
        composeRule.onNodeWithTag("courier_amount_due").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_call_customer").assertIsDisplayed()
        composeRule.onNodeWithTag("courier_step_primary").assertIsEnabled()
    }

    @Test
    fun captureCourierScreens() {
        val shotsDir = File(
            InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
            "shots",
        ).apply { mkdirs() }
        val now = System.currentTimeMillis()
        val screens: List<Pair<String, @Composable () -> Unit>> = listOf(
            "courier-off-shift" to {
                CourierOffShiftContent(
                    state = CourierOffShiftUiState(formattedPhone = "0100 123 4567"),
                    onSignOut = {},
                    onStartShift = {},
                )
            },
            "courier-waiting" to {
                CourierWaitingContent(
                    state = CourierHomeUiState(
                        work = CourierWorkState(phase = CourierPhase.ON_SHIFT, shift = shift, link = TrackingLink.LIVE),
                    ),
                    onEndShift = {},
                    onAllowLocation = {},
                    onDismissProblem = {},
                    showMap = false,
                )
            },
            "courier-offer" to {
                CourierOfferContent(
                    offer = offer(now + 38_000),
                    busy = false,
                    problem = null,
                    onAccept = {},
                    onDecline = {},
                    onExpired = {},
                    onDismissProblem = {},
                    nowMs = { now },
                )
            },
            "courier-step-shop" to { orderScreen(stateFor(order(OrderState.ACCEPTED, CourierAction.ARRIVE_AT_SOURCE)), showMap = true) },
            "courier-step-price" to {
                orderScreen(stateFor(order(OrderState.AT_SOURCE, CourierAction.ENTER_PRICE), CourierStepInput(priceText = "120")))
            },
            "courier-step-wait" to {
                orderScreen(stateFor(order(OrderState.PRICE_PENDING, CourierAction.ENTER_PRICE, quoted = 18_000)))
            },
            "courier-step-buy" to {
                orderScreen(stateFor(order(OrderState.PRICE_PENDING, CourierAction.MARK_PURCHASED, quoted = 12_000)))
            },
            "courier-step-customer" to {
                orderScreen(stateFor(order(OrderState.ON_THE_WAY, CourierAction.ARRIVE_AT_CUSTOMER, quoted = 12_000)), showMap = true)
            },
            "courier-step-handover" to {
                orderScreen(stateFor(order(OrderState.ARRIVED, CourierAction.MARK_DELIVERED, quoted = 12_000, due = 14_000)))
            },
            "courier-step-problem" to {
                orderScreen(stateFor(order(OrderState.ACCEPTED, CourierAction.ARRIVE_AT_SOURCE), problem = CourierProblem.Offline))
            },
        )
        val mapScreens = setOf("courier-step-shop", "courier-step-customer")
        var activeIndex by mutableStateOf(0)
        var activeMode by mutableStateOf("normal")
        composeRule.setContent {
            MinyaTheme {
                val content = screens[activeIndex].second
                when (activeMode) {
                    "360dp" -> DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 760.dp))) { content() }
                    "largest" -> DeviceConfigurationOverride(
                        DeviceConfigurationOverride.FontScale(2.0f) then
                            DeviceConfigurationOverride.ForcedSize(DpSize(360.dp, 760.dp)),
                    ) { content() }
                    else -> content()
                }
            }
        }
        for (mode in listOf("normal", "360dp", "largest")) {
            for (idx in screens.indices) {
                val name = screens[idx].first
                composeRule.runOnIdle {
                    activeMode = mode
                    activeIndex = idx
                }
                composeRule.waitForIdle()
                if (name in mapScreens) {
                    Thread.sleep(1_400L)
                    composeRule.waitForIdle()
                }
                val bitmap = composeRule.onRoot().captureToImage().asAndroidBitmap()
                val outFile = File(shotsDir, "${name}_$mode.png")
                FileOutputStream(outFile).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                assertTrue(outFile.length() > 0L)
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
