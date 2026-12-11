package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.tracking.LiveEvent
import kotlin.random.Random
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LiveOrderClientTest {
    private class FakeSocket(val onEvent: (SocketEvent) -> Unit) : LiveConnection {
        var closed = false
        override fun send(text: String) = !closed
        override fun close() { closed = true }
    }

    /** Waits are always the longest allowed ones. */
    private object Longest : Random() {
        override fun nextBits(bitCount: Int) = 0
        override fun nextLong(until: Long) = until - 1
    }

    private val sockets = mutableListOf<FakeSocket>()
    private var ticket: Result<LiveTicketDto> = Result.success(LiveTicketDto("t", "city"))
    private val events = mutableListOf<LiveEvent>()

    private fun TestScope.watch() = backgroundScope.launch {
        LiveOrderClient({ ticket }, { _, on -> FakeSocket(on).also { sockets += it } }, { currentTime }, Longest)
            .watch("o").toList(events)
    }.also { runCurrent() }

    private fun TestScope.close(code: Int) {
        sockets.last().onEvent(SocketEvent.Closed(code))
        runCurrent()
    }

    @Test
    fun waitsLongerAfterEachFailureAndStartsOverAfterAStableConnection() = runTest {
        watch()
        for (wait in listOf(4_000L, 8_000L, 16_000L, 30_000L, 30_000L)) {
            val before = sockets.size
            close(1006)
            advanceTimeBy(wait)
            assertEquals(before, sockets.size)
            advanceTimeBy(1)
            runCurrent()
            assertEquals(before + 1, sockets.size)
        }
        sockets.last().onEvent(SocketEvent.Opened)
        runCurrent()
        advanceTimeBy(30_000)
        val before = sockets.size
        close(1006)
        advanceTimeBy(4_001)
        assertEquals(before + 1, sockets.size)
    }

    @Test
    fun obeysTheCloseCodes() = runTest {
        watch()
        close(4008)
        advanceTimeBy(60_000)
        assertEquals(1, sockets.size)
        advanceTimeBy(4_001)
        assertEquals(2, sockets.size)
        close(4001)
        advanceTimeBy(600_000)
        assertEquals(2, sockets.size)
    }

    @Test
    fun stopsWhenTheOrderHasNoCourierAnyMore() = runTest {
        ticket = Result.failure(ApiError.NotFound())
        val job = watch()
        advanceTimeBy(600_000)
        assertTrue(job.isCompleted)
        assertTrue(sockets.isEmpty())
    }

    @Test
    fun keepsTryingWithoutANetwork() = runTest {
        ticket = Result.failure(ApiError.Offline)
        watch()
        advanceTimeBy(60_000)
        ticket = Result.success(LiveTicketDto("t", "city"))
        advanceTimeBy(30_001)
        assertEquals(1, sockets.size)
    }

    @Test
    fun readsFramesOnceAndSurvivesNonsense() = runTest {
        watch()
        val changed = """{"t":"evt","id":"e1","o":"o","v":7,"k":"mark_arrived"}"""
        for (
        text in listOf(
            """{"t":"cour","ts":1000,"p":[[0,30511930,31346540,90,50,8],[2000,30512000,31346600,95,50,8]]}""",
            changed, changed, """{"t":"lost","at":5}""", "{", """{"t":"cour","ts":1}""", """{"t":"new"}""",
        )
        ) sockets.last().onEvent(SocketEvent.Text(text))
        runCurrent()

        val positions = events.filterIsInstance<LiveEvent.Positions>().single().samples
        assertEquals(listOf(1_000L, 3_000L), positions.map { it.atMs })
        assertEquals(30.51193, positions[0].point.lat, 1e-9)
        assertEquals(listOf(LiveEvent.OrderChanged(7), LiveEvent.CourierLost), events.drop(1))
    }

    @Test
    fun leavingTheScreenClosesTheSocket() = runTest {
        val job = watch()
        assertFalse(sockets.single().closed)
        job.cancel()
        runCurrent()
        assertTrue(sockets.single().closed)
        advanceTimeBy(600_000)
        assertEquals(1, sockets.size)
    }

    @Test
    fun speaksToARealSocketServer() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse.Builder().body("""{"ticket":"abc.def","city_id":"c1"}""").build())
            server.enqueue(
                MockResponse.Builder().webSocketUpgrade(
                    object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            webSocket.send("""{"t":"cour","ts":1,"p":[[0,1000000,2000000,0,0,5]]}""")
                        }

                        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                            webSocket.close(code, null)
                        }
                    },
                ).build(),
            )
            server.start()
            val config = ApiConfig(server.url("/").toString(), "x", "k")
            val http = MinyaHttpClientFactory.create()
            val tokens = object : AccessTokenProvider {
                override suspend fun currentAccessToken() = TokenResult.Token("jwt")
                override suspend fun refreshAccessToken(failedAccessToken: String) = TokenResult.SignedOut
            }
            val live = LiveOrderClient(MinyaApiClient(config, http, tokens), http, config)
            val seen = runBlocking { withTimeout(10_000) { live.watch("o1").first { it is LiveEvent.Positions } } }
            assertEquals(2.0, (seen as LiveEvent.Positions).samples.single().point.lng, 1e-9)

            assertEquals("""{"orderId":"o1"}""", server.takeRequest().body!!.utf8())
            val upgrade = server.takeRequest()
            assertEquals("/v1/realtime/c1", upgrade.target)
            assertEquals("minya.v1, abc.def", upgrade.headers["Sec-WebSocket-Protocol"])
        }
    }
}
