package com.minyadelivery.core.network

import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.LocationFix
import kotlin.random.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CourierLiveClientTest {
    private class FakeSocket(val onEvent: (SocketEvent) -> Unit) : LiveConnection {
        val sent = mutableListOf<String>()
        var accepts = true
        override fun send(text: String) = accepts.also { if (it) sent += text }
        override fun close() = Unit
    }

    private object Shortest : Random() {
        override fun nextBits(bitCount: Int) = 0
        override fun nextLong(until: Long) = 0L
    }

    private val sockets = mutableListOf<FakeSocket>()
    private val events = mutableListOf<CourierLiveEvent>()

    private fun TestScope.client(busy: Boolean = true) =
        CourierLiveClient({ Result.success(LiveTicketDto("t", "city")) }, { _, on -> FakeSocket(on).also { sockets += it } }, { currentTime }, Shortest)
            .also { c -> backgroundScope.launch { c.connect { busy }.toList(events) }; runCurrent() }

    private fun fix(atMs: Long, lat: Double = 30.514601) = LocationFix(atMs, GeoPoint(lat, 31.348), 370.0, 4.25, 7.6)

    private fun TestScope.open() {
        sockets.last().onEvent(SocketEvent.Opened)
        runCurrent()
    }

    @Test
    fun aLocFrameFollowsTheProtocol() = runTest {
        val c = client()
        open()
        c.send(fix(1_000_000))
        val frame = networkJson.parseToJsonElement(sockets.last().sent.single()).jsonObject
        assertEquals("loc", frame.getValue("t").jsonPrimitive.content)
        assertEquals(1, frame.getValue("s").jsonPrimitive.int)
        assertEquals(1_000_000L, frame.getValue("ts").jsonPrimitive.long)
        assertEquals("busy", frame.getValue("st").jsonPrimitive.content)
        val point = frame.getValue("p").jsonArray.single().jsonArray.map { it.jsonPrimitive.long }
        // [dt, lat×1e6, lng×1e6, bearing 0..359, speed dm/s, accuracy m]
        assertEquals(listOf(0L, 30_514_601L, 31_348_000L, 10L, 43L, 8L), point)
    }

    @Test
    fun offlinePointsWaitAndGoOutNewestTwentyOnReconnect() = runTest {
        val c = client()
        // No socket yet: everything waits, only the newest 20.
        (1..25).forEach { c.send(fix(it * 1_000L)) }
        assertEquals(20, c.unsent)
        open()
        val frame = networkJson.parseToJsonElement(sockets.last().sent.single()).jsonObject
        val points = frame.getValue("p").jsonArray
        assertEquals(20, points.size)
        assertEquals(6_000L, frame.getValue("ts").jsonPrimitive.long)
        assertEquals(19_000L, points.last().jsonArray[0].jsonPrimitive.long)
        assertEquals(0, c.unsent)
    }

    @Test
    fun aFrameThatCannotBeQueuedIsKeptAndTheSequenceKeepsRising() = runTest {
        val c = client()
        open()
        sockets.last().accepts = false
        c.send(fix(1_000))
        assertEquals(1, c.unsent)
        sockets.last().accepts = true
        c.send(fix(2_000))
        val frame = networkJson.parseToJsonElement(sockets.last().sent.single()).jsonObject
        assertEquals(2, frame.getValue("p").jsonArray.size)
        assertEquals(2, frame.getValue("s").jsonPrimitive.int)
    }

    @Test
    fun configAndOrderEventsReachTheAppOnceEach() = runTest {
        client()
        open()
        sockets.last().onEvent(SocketEvent.Text("""{"t":"cfg","ivl":{"busy":5000,"free":15000,"idle":60000},"smp":2000}"""))
        repeat(2) { sockets.last().onEvent(SocketEvent.Text("""{"t":"evt","id":"e1","o":"order-1","v":7,"k":"accepted"}""")) }
        runCurrent()
        assertTrue(events.any { it is CourierLiveEvent.Config && it.intervals.freeMs == 15_000L })
        assertEquals(listOf(CourierLiveEvent.OrderChanged("order-1", 7)), events.filterIsInstance<CourierLiveEvent.OrderChanged>())
    }

    @Test
    fun replacedByANewerSocketStopsWithoutRetry() = runTest {
        client()
        open()
        sockets.last().onEvent(SocketEvent.Closed(4001))
        advanceTimeBy(120_000)
        runCurrent()
        assertEquals(1, sockets.size)
    }
}
