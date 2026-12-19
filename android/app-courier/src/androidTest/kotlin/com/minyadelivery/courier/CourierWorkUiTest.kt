package com.minyadelivery.courier

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.remember
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.minyadelivery.core.designsystem.components.PrimaryButton
import com.minyadelivery.core.designsystem.theme.MinyaTheme
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierCurrent
import com.minyadelivery.core.domain.CourierLive
import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.OrderCommandResult
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.map.BundledTown
import com.minyadelivery.feature.courier.CourierSession
import com.minyadelivery.feature.courier.CourierWorkScreen
import com.minyadelivery.feature.courier.CourierWorkViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A whole order on the courier's phone, against a server that follows docs/ORDER_STATES.md. */
@RunWith(AndroidJUnit4::class)
class CourierWorkUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private class Server : CourierApi {
        var offered = true
        var state: OrderState? = null
        var quoted: Long? = null
        var approved: Long? = null
        var approvedBy: Any? = null
        val actions = mutableListOf<CourierAction>()
        val keys = mutableListOf<String>()
        var receipt: Any? = null
        var collected: Any? = null
        private var version = 4

        private fun allowed() = when (state) {
            OrderState.ACCEPTED -> listOf(CourierAction.ARRIVE_AT_SOURCE)
            OrderState.AT_SOURCE -> listOf(CourierAction.ENTER_PRICE)
            OrderState.PRICE_PENDING ->
                if (approved == quoted) {
                    listOf(CourierAction.ENTER_PRICE, CourierAction.MARK_PURCHASED)
                } else {
                    listOf(CourierAction.ENTER_PRICE, CourierAction.APPROVE_PRICE, CourierAction.REJECT_PRICE)
                }
            OrderState.PURCHASED -> listOf(CourierAction.START_DELIVERY)
            OrderState.ON_THE_WAY -> listOf(CourierAction.ARRIVE_AT_CUSTOMER)
            OrderState.ARRIVED -> listOf(CourierAction.MARK_DELIVERED)
            else -> emptyList()
        }

        override suspend fun startShift() = Result.success(Unit)
        override suspend fun endShift() = Result.success(Unit)

        override suspend fun current(): Result<CourierCurrent> {
            val offer = if (offered) {
                CourierOffer(
                    "o", version, System.currentTimeMillis() + 45_000, "وسط البلد", "شارع سعد زغلول", "عيش", "الفرن",
                    10_000, 2_000, PaymentMethod.CASH, listOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER),
                )
            } else {
                null
            }
            val order = state?.let {
                CourierOrder(
                    "o", it, version, "سلمى", "+201000000011", "وسط البلد", "شارع سعد زغلول", null, GeoPoint(30.51, 31.35),
                    "عيش", "الفرن", GeoPoint(30.52, 31.34), 10_000, 2_000, quoted, approved, PaymentMethod.CASH, PaymentState.UNPAID,
                    if (it.ordinal >= OrderState.PURCHASED.ordinal) (quoted ?: 0) + 2_000 else null, null, allowed(),
                )
            }
            return Result.success(CourierCurrent(offer, order))
        }

        override suspend fun sendCommand(
            orderId: String,
            idempotencyKey: String,
            action: CourierAction,
            expectedVersion: Int,
            payload: Map<String, Any>,
        ): Result<OrderCommandResult> {
            actions += action
            keys += idempotencyKey
            state = when (action) {
                CourierAction.ACCEPT_OFFER -> { offered = false; OrderState.ACCEPTED }
                CourierAction.ARRIVE_AT_SOURCE -> OrderState.AT_SOURCE
                CourierAction.ENTER_PRICE -> { quoted = payload["quoted_price_piastres"] as Long; approved = null; OrderState.PRICE_PENDING }
                CourierAction.MARK_PURCHASED -> { receipt = payload["receipt_attachment_path"]; OrderState.PURCHASED }
                CourierAction.START_DELIVERY -> OrderState.ON_THE_WAY
                CourierAction.ARRIVE_AT_CUSTOMER -> OrderState.ARRIVED
                CourierAction.MARK_DELIVERED -> { collected = payload["collected_piastres"]; null }
                CourierAction.DECLINE_OFFER -> { offered = false; null }
                CourierAction.APPROVE_PRICE -> { approved = quoted; approvedBy = payload["by"]; OrderState.PRICE_PENDING }
                CourierAction.REJECT_PRICE -> OrderState.CANCELLED
                CourierAction.CLOSE_UNAVAILABLE -> null
                CourierAction.REPORT_PROBLEM, CourierAction.MOVE_DROP, CourierAction.SET_PURCHASE_SHOP -> state
            }
            version += 1
            return Result.success(OrderCommandResult("o", state ?: OrderState.DELIVERED, version, 10_000, 2_000, quoted, null, false, null, null, "e$version"))
        }

        override suspend fun createUploadSlot(orderId: String, contentType: String, sizeBytes: Long) =
            Result.success(UploadSlot(orderId, "orders/o/receipt.jpg", "https://upload.invalid", "x"))

        override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray) = Result.success(Unit)
    }

    private object NoSocket : CourierLive {
        override fun connect(busy: () -> Boolean): Flow<CourierLiveEvent> = emptyFlow()
        override fun send(fix: LocationFix) = Unit
    }

    private fun waitFor(tag: String) = composeRule.waitUntil(5_000) {
        composeRule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    }

    private fun waitForText(text: String) = composeRule.waitUntil(5_000) {
        composeRule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    }

    private fun press(tag: String = "courier_main") {
        val node = composeRule.onNodeWithTag(tag)
        // The sheet scrolls; the offer's buttons do not.
        runCatching { node.performScrollTo() }
        node.performClick()
    }

    @Test
    fun offerToDeliveredStepByStep() {
        val server = Server()
        val town = BundledTown(InstrumentationRegistry.getInstrumentation().targetContext)
        lateinit var vm: CourierWorkViewModel
        composeRule.setContent {
            MinyaTheme {
                vm = remember {
                    CourierWorkViewModel(
                        server, CourierSession(NoSocket, CoroutineScope(Dispatchers.Default)), town::streets,
                        steadyClockMs = android.os.SystemClock::elapsedRealtime, pollMs = 500, undoMs = 0,
                    )
                }
                CourierWorkScreen(vm, town, offShift = { _, _, onStart ->
                    Box { PrimaryButton("start", onStart) }
                })
            }
        }
        composeRule.runOnIdle { vm.startShift() }

        waitFor("courier_offer")
        press("offer_accept")
        waitForText("رايح المحل")
        press()
        waitFor("courier_pad")
        press("pad_8")
        press("pad_0")
        press()
        // Nothing is bought before the customer's yes, recorded here from WhatsApp.
        waitFor("courier_price_phone_yes")
        press("courier_price_phone_yes")
        press("courier_price_by_whatsapp")

        // The purchase waits for the receipt's photo; the swipe then buys and the way to the customer starts by itself.
        waitFor("courier_receipt")
        composeRule.runOnIdle { vm.attachReceipt(byteArrayOf(1, 2, 3)) }
        waitForText("الفاتورة اتصورت")
        press()
        waitForText("في الطريق للزبون")
        press()
        waitFor("courier_amount_due")
        press()
        waitFor("courier_waiting")

        assertEquals(
            listOf(
                CourierAction.ACCEPT_OFFER, CourierAction.ARRIVE_AT_SOURCE, CourierAction.ENTER_PRICE, CourierAction.APPROVE_PRICE,
                CourierAction.MARK_PURCHASED,
                CourierAction.START_DELIVERY, CourierAction.ARRIVE_AT_CUSTOMER, CourierAction.MARK_DELIVERED,
            ),
            server.actions,
        )
        assertEquals(server.keys.size, server.keys.toSet().size)
        assertEquals(8_000L, server.quoted)
        assertEquals("whatsapp", server.approvedBy)
        assertEquals("orders/o/receipt.jpg", server.receipt)
        assertEquals(10_000L, server.collected)
    }
}
