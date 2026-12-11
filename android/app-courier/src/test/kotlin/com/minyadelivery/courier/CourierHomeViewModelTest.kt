package com.minyadelivery.courier

import com.minyadelivery.core.domain.AuthError
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.AuthSession
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierCurrent
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierShift
import com.minyadelivery.core.domain.courier.CourierStepKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CourierHomeViewModelTest {

    private class FakeAuth : AuthRepository {
        override val sessionState: StateFlow<SessionState> =
            MutableStateFlow(SessionState.SignedIn(AuthSession("a", "r", 0, "u1", "+201001234567")))
        override val sessionNotice: StateFlow<AuthError?> = MutableStateFlow(null)
        var signedOut = false
        override fun consumeSessionNotice() = Unit
        override suspend fun sendOtp(canonicalPhone: String): Result<Unit> = Result.success(Unit)
        override suspend fun verifyOtp(canonicalPhone: String, code: String): Result<AuthSession> = error("unused")
        override suspend fun verifySessionRole() = Unit
        override suspend fun signOut() {
            signedOut = true
        }
    }

    private val shift = CourierShift("s1", "c1", "t")

    private fun order(state: OrderState, version: Int, vararg actions: CourierAction) = CourierOrder(
        id = "o1", cityId = "c1", state = state, version = version,
        customerName = null, customerPhone = null,
        zoneName = "وسط", addressStreet = "شارع", addressLandmark = null, addressPoint = GeoPoint(30.52, 31.34),
        requestText = "عيش", purchasePlaceText = null, purchasePoint = GeoPoint(30.525, 31.345),
        budgetPiastres = 5_000, deliveryFeePiastres = 1_500, quotedPricePiastres = 7_000, approvedPricePiastres = null,
        paymentMethod = PaymentMethod.CASH, paymentState = PaymentState.UNPAID,
        amountDuePiastres = null, collectedPiastres = null, allowedActions = actions.toList(),
    )

    private fun viewModelTest(block: suspend TestScope.(FakeCourierApi, CourierWork, CourierHomeViewModel) -> Unit) {
        val dispatcher = StandardTestDispatcher()
        Dispatchers.setMain(dispatcher)
        try {
            runTest(dispatcher) {
                val api = FakeCourierApi()
                val work = CourierWork(api, FakeCourierLink(), backgroundScope, nowMs = { 0L }, newKey = { "k" })
                val vm = CourierHomeViewModel(FakeAuth(), work, routerSource = null)
                backgroundScope.launch { vm.uiState.collect {} }
                block(api, work, vm)
                vm.viewModelScope.cancel()
            }
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun priceAcceptsArabicDigitsAndFlagsAnAmountOverTheBudget() = viewModelTest { api, work, vm ->
        api.current = CourierCurrent(null, order(OrderState.AT_SOURCE, 6, CourierAction.ENTER_PRICE), shift)
        work.refresh()
        runCurrent()
        vm.onPriceChange("٧٠ ج")
        runCurrent()
        assertEquals("70", vm.uiState.value.input.priceText)
        assertEquals(7_000L, vm.uiState.value.typedPricePiastres)
        assertTrue(vm.uiState.value.priceOverBudget)
        vm.onPriceChange("0")
        runCurrent()
        assertNull("zero is no price", vm.uiState.value.typedPricePiastres)

        vm.onPriceChange("45")
        runCurrent()
        assertFalse(vm.uiState.value.priceOverBudget)
        vm.onPrimary()
        runCurrent()
        val sent = api.commands.single()
        assertEquals(CourierAction.ENTER_PRICE, sent.action)
        assertEquals(4_500L, sent.payload.quotedPricePiastres)
        assertNull(sent.payload.priceAttachmentPath)
    }

    @Test
    fun buyingNeedsTheReceiptAndInputsClearWhenTheStepMoves() = viewModelTest { api, work, vm ->
        api.current = CourierCurrent(null, order(OrderState.PRICE_PENDING, 7, CourierAction.MARK_PURCHASED), shift)
        work.refresh()
        runCurrent()
        assertEquals(CourierStepKind.BUY_WITH_RECEIPT, vm.uiState.value.step?.kind)
        vm.onPrimary()
        runCurrent()
        assertTrue("no receipt, nothing sent", api.commands.isEmpty())

        vm.onReceiptPhoto(CourierPhoto("r", ByteArray(3)))
        vm.onReceiptPhoto(null) // an unreadable retake keeps the good one
        runCurrent()
        assertTrue(vm.uiState.value.input.photoUnreadable)
        assertEquals("r", vm.uiState.value.input.receiptPhoto?.localId)

        api.current = CourierCurrent(null, order(OrderState.PURCHASED, 8, CourierAction.START_DELIVERY), shift)
        vm.onPrimary()
        runCurrent()
        assertEquals(CourierAction.MARK_PURCHASED, api.commands.single().action)
        assertEquals(CourierStepKind.START_DELIVERY, vm.uiState.value.step?.kind)
        assertNull("cleared for the next step", vm.uiState.value.input.receiptPhoto)
    }

    @Test
    fun waitingForApprovalHasNoPrimaryButCanResendAPrice() = viewModelTest { api, work, vm ->
        api.current = CourierCurrent(null, order(OrderState.PRICE_PENDING, 7, CourierAction.ENTER_PRICE), shift)
        work.refresh()
        runCurrent()
        assertEquals(CourierStepKind.WAIT_FOR_APPROVAL, vm.uiState.value.step?.kind)
        vm.onPrimary()
        runCurrent()
        assertTrue(api.commands.isEmpty())
        vm.onPriceChange("60")
        vm.onResendPrice()
        runCurrent()
        assertEquals(6_000L, api.commands.single().payload.quotedPricePiastres)
        assertEquals(7, api.commands.single().version)
    }
}
