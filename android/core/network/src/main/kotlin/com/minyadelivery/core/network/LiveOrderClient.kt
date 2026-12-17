package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.LiveEvent
import com.minyadelivery.core.domain.tracking.OrderLive
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ProducerScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

@Serializable
internal data class LiveTicketDto(val ticket: String, @SerialName("city_id") val cityId: String)

internal sealed interface SocketEvent {
    data object Opened : SocketEvent
    data class Text(val text: String) : SocketEvent
    data class Closed(val code: Int) : SocketEvent
}

/** One open socket. [send] is false when the text could not be queued (closed or full). */
internal interface LiveConnection : AutoCloseable {
    fun send(text: String): Boolean
}

/** Opens one socket and reports what happens on it; the last event is always [SocketEvent.Closed]. */
internal fun interface LiveSockets {
    fun open(ticket: LiveTicketDto, onEvent: (SocketEvent) -> Unit): LiveConnection
}

/** The customer's live connection: docs/REALTIME_PROTOCOL.md, "Client rules". */
class LiveOrderClient internal constructor(
    private val getTicket: suspend (orderId: String) -> Result<LiveTicketDto>,
    private val sockets: LiveSockets,
    private val nowMs: () -> Long,
    private val random: Random,
) : OrderLive {

    constructor(apiClient: MinyaApiClient, httpClient: OkHttpClient, config: ApiConfig) : this(
        getTicket = { orderId ->
            apiClient.post("/v1/realtime/ticket", buildJsonObject { put("orderId", orderId) }.toString())
                .mapCatching { networkJson.decodeFromString<LiveTicketDto>(it) }
        },
        sockets = OkHttpLiveSockets(httpClient, config),
        nowMs = { System.nanoTime() / 1_000_000 },
        random = Random.Default,
    )

    private enum class After { RETRY, START_OVER, WAIT_LONG, STOP }

    override fun watch(orderId: String): Flow<LiveEvent> = channelFlow {
        var attempt = 0
        val seenEvents = LinkedHashSet<String>()
        while (true) {
            val openedAt = longArrayOf(NEVER)
            val after = connect(orderId, seenEvents) { openedAt[0] = nowMs() }
            send(LiveEvent.Connection(up = false))
            if (after == After.STOP) return@channelFlow
            val wasStable = openedAt[0] != NEVER && nowMs() - openedAt[0] >= STABLE_AFTER_MS
            if (wasStable || after == After.START_OVER) attempt = 0
            val longest = (FIRST_WAIT_MS shl attempt).coerceAtMost(LONGEST_WAIT_MS)
            attempt = (attempt + 1).coerceAtMost(10)
            delay((if (after == After.WAIT_LONG) SLOW_WAIT_MS else 0L) + random.nextLong(longest + 1))
        }
    }

    private suspend fun ProducerScope<LiveEvent>.connect(
        orderId: String,
        seenEvents: LinkedHashSet<String>,
        onOpen: () -> Unit,
    ): After {
        val ticket = getTicket(orderId).getOrElse { err ->
            if (err is CancellationException) throw err
            // No courier on this order any more, so there is nothing to watch.
            return if (err is ApiError.NotFound) After.STOP else After.RETRY
        }
        val events = Channel<SocketEvent>(Channel.UNLIMITED)
        sockets.open(ticket) { events.trySend(it) }.use {
            for (event in events) {
                when (event) {
                    SocketEvent.Opened -> {
                        onOpen()
                        send(LiveEvent.Connection(up = true))
                    }
                    is SocketEvent.Text -> parseFrame(event.text, seenEvents)?.let { send(it) }
                    is SocketEvent.Closed -> return when (event.code) {
                        REPLACED -> After.STOP
                        INVALID, FLOOD -> After.WAIT_LONG
                        SESSION_OVER -> After.START_OVER
                        else -> After.RETRY
                    }
                }
            }
        }
        return After.RETRY
    }

    private fun parseFrame(text: String, seenEvents: LinkedHashSet<String>): LiveEvent? = runCatching {
        val frame = networkJson.parseToJsonElement(text) as JsonObject
        when (frame.getValue("t").jsonPrimitive.content) {
            "cour" -> {
                val ts = frame.getValue("ts").jsonPrimitive.long
                LiveEvent.Positions(frame.getValue("p").jsonArray.map { sample(ts, it.jsonArray) })
            }
            "lost" -> LiveEvent.CourierLost
            "evt" -> {
                val isNew = seenEvents.add(frame.getValue("id").jsonPrimitive.content)
                if (seenEvents.size > REMEMBERED_EVENTS) seenEvents.remove(seenEvents.first())
                if (isNew) LiveEvent.OrderChanged(frame.getValue("v").jsonPrimitive.int) else null
            }
            else -> null
        }
    }.getOrNull()

    /** `[dt, lat, lng, bearing, speed, accuracy]` with degrees × 1e6. */
    private fun sample(ts: Long, point: JsonArray) = CourierSample(
        atMs = ts + point[0].jsonPrimitive.long,
        point = GeoPoint(lat = point[1].jsonPrimitive.double / 1e6, lng = point[2].jsonPrimitive.double / 1e6),
        headingDeg = point[3].jsonPrimitive.double,
        speedMs = point[4].jsonPrimitive.double / 10,
    )

    private companion object {
        const val NEVER = Long.MIN_VALUE
        const val FIRST_WAIT_MS = 4_000L
        const val LONGEST_WAIT_MS = 30_000L
        const val STABLE_AFTER_MS = 30_000L
        const val SLOW_WAIT_MS = 60_000L
        const val REMEMBERED_EVENTS = 200
        const val REPLACED = 4001
        const val INVALID = 4002
        const val SESSION_OVER = 4003
        const val FLOOD = 4008
    }
}

internal class OkHttpLiveSockets(httpClient: OkHttpClient, private val config: ApiConfig) : LiveSockets {
    // The ping finds out that a connection died without a word, as mobile networks do.
    private val client = httpClient.newBuilder().pingInterval(25, TimeUnit.SECONDS).build()

    override fun open(ticket: LiveTicketDto, onEvent: (SocketEvent) -> Unit): LiveConnection {
        val request = Request.Builder()
            .url("${config.apiBaseUrl.trim().trimEnd('/')}/v1/realtime/${ticket.cityId}")
            .header("Sec-WebSocket-Protocol", "minya.v1, ${ticket.ticket}")
            .build()
        val socket = client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) = onEvent(SocketEvent.Opened)
                override fun onMessage(webSocket: WebSocket, text: String) = onEvent(SocketEvent.Text(text))
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(NORMAL, null)
                    onEvent(SocketEvent.Closed(code))
                }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
                    onEvent(SocketEvent.Closed(ABNORMAL))
            },
        )
        return object : LiveConnection {
            override fun send(text: String): Boolean = socket.send(text)
            override fun close() {
                if (!socket.close(NORMAL, null)) socket.cancel()
            }
        }
    }

    private companion object {
        const val NORMAL = 1000
        const val ABNORMAL = 1006
    }
}
