package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.PaymentState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandQueueTest {
    private fun order(state: OrderState = OrderState.ACCEPTED) = CourierOrder(
        id = "o", state = state, version = 1, customerName = null, customerPhone = null, zoneName = "z",
        addressStreet = "s", addressLandmark = null, addressPoint = GeoPoint(1.0, 2.0), requestText = "r",
        purchasePlaceText = null, purchasePoint = GeoPoint(3.0, 4.0), budgetPiastres = 10_000, deliveryFeePiastres = 0,
        quotedPricePiastres = null, approvedPricePiastres = null, paymentMethod = PaymentMethod.CASH,
        paymentState = PaymentState.UNPAID, amountDuePiastres = null, collectedPiastres = null, allowedActions = emptyList(),
    )

    private fun cmd(action: CourierAction, readyAt: Long = 0, orderId: String = "o") =
        QueuedCommand(action, orderId, 1, emptyMap(), readyAt, projection = { afterAction(it, action) })

    @Test
    fun commandsGoOutInTheOrderTheyWereGiven() {
        val q = CommandQueue()
        val a = cmd(CourierAction.ARRIVE_AT_SOURCE)
        val b = cmd(CourierAction.MARK_PURCHASED)
        q.add(a)
        q.add(b)
        assertSame(a, q.next(0))
        q.done(a, 2)
        assertSame(b, q.next(0))
        // The next one continues from the version the server gave.
        assertEquals(2, b.version)
    }

    @Test
    fun aDoubleTapIsNotQueuedTwice() {
        val q = CommandQueue()
        assertTrue(q.add(cmd(CourierAction.ARRIVE_AT_SOURCE)))
        assertFalse(q.add(cmd(CourierAction.ARRIVE_AT_SOURCE)))
        assertEquals(1, q.size)
    }

    @Test
    fun aCommandIsHeldForTheUndoTimeAndCanBeTakenBack() {
        val q = CommandQueue()
        val a = cmd(CourierAction.MARK_PURCHASED, readyAt = 5_000)
        q.add(a)
        assertNull(q.next(4_999))
        assertSame(a, q.held(1_000))
        assertEquals(listOf(a), q.undo(4_999))
        assertEquals(0, q.size)
    }

    @Test
    fun aSentCommandCannotBeUndone() {
        val q = CommandQueue()
        q.add(cmd(CourierAction.MARK_PURCHASED, readyAt = 5_000))
        assertTrue(q.undo(5_000).isEmpty())
        assertEquals(1, q.size)
    }

    @Test
    fun aRefusalDropsItAndEverythingBuiltOnIt() {
        val q = CommandQueue()
        val a = cmd(CourierAction.ARRIVE_AT_SOURCE)
        val b = cmd(CourierAction.MARK_PURCHASED)
        val other = cmd(CourierAction.MARK_PURCHASED, orderId = "p")
        q.add(a)
        q.add(b)
        q.add(other)
        assertEquals(listOf(a, b), q.refused(a))
        assertEquals(listOf(other), q.all)
    }

    @Test
    fun theCourierSeesTheWaitingStepsAlreadyDone() {
        val q = CommandQueue()
        q.add(cmd(CourierAction.ARRIVE_AT_SOURCE))
        assertEquals(OrderState.AT_SOURCE, q.shown(order())!!.state)
        q.add(cmd(CourierAction.MARK_PURCHASED))
        q.add(cmd(CourierAction.START_DELIVERY))
        assertEquals(OrderState.ON_THE_WAY, q.shown(order())!!.state)
        q.add(cmd(CourierAction.MARK_DELIVERED))
        // Delivered: the order is over, nothing left to show.
        assertNull(q.shown(order()))
    }

    @Test
    fun otherOrdersAreNotShownThroughIt() {
        val q = CommandQueue()
        q.add(cmd(CourierAction.ARRIVE_AT_SOURCE, orderId = "p"))
        assertEquals(OrderState.ACCEPTED, q.shown(order())!!.state)
    }

    @Test
    fun undoTakesBackAGroupEvenWhenTheClockMovedBetweenItsCommands() {
        val q = CommandQueue()
        val group = Any()
        val buy = QueuedCommand(CourierAction.MARK_PURCHASED, "o", 1, emptyMap(), readyAtMs = 5_000, group = group)
        val start = QueuedCommand(CourierAction.START_DELIVERY, "o", 1, emptyMap(), readyAtMs = 5_007, group = group)
        q.add(buy)
        q.add(start)
        assertEquals(listOf(buy, start), q.undo(1_000))
        assertEquals(0, q.size)
    }

    @Test
    fun aRefusalKeepsReportsAndMovedPinsButDropsTheStepsAfterIt() {
        val q = CommandQueue()
        val arrive = cmd(CourierAction.ARRIVE_AT_SOURCE)
        val report = QueuedCommand(CourierAction.REPORT_PROBLEM, "o", 1, emptyMap(), 0, tag = "other")
        val move = QueuedCommand(CourierAction.MOVE_DROP, "o", 1, emptyMap(), 0)
        val buy = cmd(CourierAction.MARK_PURCHASED)
        listOf(arrive, report, move, buy).forEach(q::add)
        assertEquals(listOf(arrive, buy), q.refused(arrive))
        assertEquals(listOf(report, move), q.all)
    }

    @Test
    fun aCorrectedCommandTakesThePlaceOfTheWaitingOne() {
        val q = CommandQueue()
        val first = cmd(CourierAction.ENTER_PRICE)
        val second = cmd(CourierAction.ENTER_PRICE)
        q.add(first)
        q.addOrReplace(second)
        assertEquals(listOf(second), q.all)
    }
}
