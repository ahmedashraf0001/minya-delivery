package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.TrackingUpdate
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MinyaCourierTrackerTest {

    private class FakeOpener : RealtimeSocketOpener {
        val opened = mutableListOf<Pair<String, String>>()
        val listeners = mutableListOf<RealtimeSocketListener>()
        var closedCount = 0
        override fun open(cityId: String, ticket: String, listener: RealtimeSocketListener): RealtimeSocket {
            opened += cityId to ticket
            listeners += listener
            return RealtimeSocket { closedCount++ }
        }
    }

    @Test
    fun parsesCustomerFrames() {
        val cour = RealtimeFrames.parseCustomerFrame(
            """{"t":"cour","ts":1000,"p":[[0,30511930,31346540,90,55,6],[2000,30512000,31346600,95,60,5]]}""",
        ) as CustomerFrame.Courier
        assertEquals(2, cour.fixes.size)
        assertEquals(30.51193, cour.fixes[0].point.lat, 1e-9)
        assertEquals(3_000L, cour.fixes[1].atMs)
        assertEquals(5.5, cour.fixes[0].speedMps, 1e-9)
        assertEquals(CustomerFrame.Lost(77), RealtimeFrames.parseCustomerFrame("""{"t":"lost","at":77}"""))
        assertEquals(
            CustomerFrame.Event("e1", "o1", 4),
            RealtimeFrames.parseCustomerFrame("""{"t":"evt","id":"e1","o":"o1","v":4,"k":"state"}"""),
        )
        assertNull(RealtimeFrames.parseCustomerFrame("not json"))
        assertNull(RealtimeFrames.parseCustomerFrame("""{"t":"snap","now":1,"c":[]}"""))
        assertNull(RealtimeFrames.parseCustomerFrame("""{"t":"cour","ts":1,"p":[]}"""))
        assertNull(RealtimeFrames.parseCustomerFrame("""{"t":"cour","ts":1,"p":[[0,"1",2,3,4,5]]}"""))
    }

    @Test
    fun realtimeUrlKeepsTheTicketOutOfIt() {
        assertEquals("wss://api.example/v1/realtime/c-1", OkHttpRealtimeSocketOpener.realtimeUrl("https://api.example/", "c-1"))
        assertEquals("ws://127.0.0.1:8787/v1/realtime/c%2F1", OkHttpRealtimeSocketOpener.realtimeUrl("http://127.0.0.1:8787", "c/1"))
    }

    @Test
    fun connectsSendsPositionsAndDropsRepeatedOrForeignEvents() = runTest {
        val opener = FakeOpener()
        val tracker = MinyaCourierTracker(
            tickets = { Result.success(RealtimeTicket("tk", "city")) },
            opener = opener,
            nowMs = { 5_000 },
            random = { 0.0 },
        )
        val got = mutableListOf<TrackingUpdate>()
        val job = launch { tracker.track("o1").toList(got) }
        runCurrent()
        assertEquals(listOf("city" to "tk"), opener.opened)
        val l = opener.listeners.single()
        l.onOpen()
        l.onMessage("""{"t":"cour","ts":1000,"p":[[0,30511930,31346540,90,55,6]]}""")
        l.onMessage("""{"t":"evt","id":"e1","o":"o1","v":4,"k":"x"}""")
        l.onMessage("""{"t":"evt","id":"e1","o":"o1","v":4,"k":"x"}""")
        l.onMessage("""{"t":"evt","id":"e2","o":"other","v":9,"k":"x"}""")
        l.onMessage("""{"t":"lost","at":9}""")
        runCurrent()
        job.cancel()
        assertEquals(TrackingUpdate.Link(TrackingLink.CONNECTING), got[0])
        assertEquals(TrackingUpdate.Link(TrackingLink.LIVE), got[1])
        assertTrue(got[2] is TrackingUpdate.Positions)
        assertEquals(TrackingUpdate.OrderChanged("e1", 4), got[3])
        assertEquals(TrackingUpdate.Lost(9), got[4])
        assertEquals(5, got.size)
    }

    @Test
    fun reconnectsAfterADropButStopsWhenReplaced() = runTest {
        val opener = FakeOpener()
        val tracker = MinyaCourierTracker(
            tickets = { Result.success(RealtimeTicket("tk", "city")) },
            opener = opener,
            nowMs = { 0 },
            random = { 1.0 },
        )
        val got = mutableListOf<TrackingUpdate>()
        val job = launch { tracker.track("o1").toList(got) }
        runCurrent()
        opener.listeners[0].onClosed(1006)
        runCurrent()
        assertEquals(1, opener.opened.size)
        advanceTimeBy(4_001)
        runCurrent()
        assertEquals(2, opener.opened.size)
        opener.listeners[1].onClosed(4001)
        runCurrent()
        advanceTimeBy(120_000)
        assertEquals(2, opener.opened.size)
        assertEquals(TrackingUpdate.Link(TrackingLink.REPLACED), got.last())
        assertTrue(job.isCompleted)
    }

    @Test
    fun noTicketBecauseTheOrderIsNotLiveEndsTheLink() = runTest {
        val opener = FakeOpener()
        val tracker = MinyaCourierTracker(
            tickets = { Result.failure(ApiError.NotFound()) },
            opener = opener,
        )
        val got = tracker.track("o1").toList()
        assertEquals(TrackingUpdate.Link(TrackingLink.UNAVAILABLE), got.last())
        assertTrue(opener.opened.isEmpty())
    }

    @Test
    fun aFailedTicketIsRetriedAfterBackoff() = runTest {
        var calls = 0
        val opener = FakeOpener()
        val tracker = MinyaCourierTracker(
            tickets = {
                calls++
                if (calls == 1) Result.failure(ApiError.Offline) else Result.success(RealtimeTicket("tk", "c"))
            },
            opener = opener,
            random = { 0.5 },
        )
        val job = launch { tracker.track("o1").collect {} }
        runCurrent()
        assertEquals(0, opener.opened.size)
        advanceTimeBy(2_001)
        runCurrent()
        assertEquals(1, opener.opened.size)
        job.cancel()
    }
}
