package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.tracking.AfterClose
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.ReconnectPolicy
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.TrackingUpdate
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.channelFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** Answer of `POST /v1/realtime/ticket` that this app needs. */
data class RealtimeTicket(val ticket: String, val cityId: String)

fun interface RealtimeTicketSource {
    suspend fun ticketFor(orderId: String): Result<RealtimeTicket>
}

interface RealtimeSocketListener {
    fun onOpen()
    fun onMessage(text: String)

    /** Called once, for a clean close and for a failure alike (failure: 1006). */
    fun onClosed(code: Int)
}

fun interface RealtimeSocket {
    fun close()

    /** Sends a text frame on the open socket; false when it is not open. */
    fun send(text: String): Boolean = false
}

fun interface RealtimeSocketOpener {
    fun open(cityId: String, ticket: String, listener: RealtimeSocketListener): RealtimeSocket
}

@Serializable
private data class TicketRequestDto(val orderId: String)

@Serializable
private data class TicketResponseDto(
    val ticket: String,
    @kotlinx.serialization.SerialName("city_id") val cityId: String,
)

class ApiRealtimeTicketSource(private val apiClient: MinyaApiClient) : RealtimeTicketSource {
    override suspend fun ticketFor(orderId: String): Result<RealtimeTicket> =
        apiClient.post("/v1/realtime/ticket", networkJson.encodeToString(TicketRequestDto(orderId))).mapCatching { raw ->
            parseTicket(raw)
        }
}

internal fun parseTicket(raw: String): RealtimeTicket {
    val dto = try {
        networkJson.decodeFromString<TicketResponseDto>(raw)
    } catch (_: Exception) {
        throw ApiError.Unexpected(statusCode = 200, code = "invalid_response")
    }
    if (dto.ticket.isBlank() || dto.cityId.isBlank()) {
        throw ApiError.Unexpected(statusCode = 200, code = "invalid_response")
    }
    return RealtimeTicket(dto.ticket, dto.cityId)
}

/**
 * Opens `GET /v1/realtime/:cityId` with the ticket in `Sec-WebSocket-Protocol`, never in the URL.
 */
class OkHttpRealtimeSocketOpener(
    private val apiBaseUrl: String,
    baseClient: OkHttpClient,
) : RealtimeSocketOpener {
    private val client: OkHttpClient = baseClient.newBuilder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(PING_SECONDS, TimeUnit.SECONDS)
        .build()

    override fun open(cityId: String, ticket: String, listener: RealtimeSocketListener): RealtimeSocket {
        val request = Request.Builder()
            .url(realtimeUrl(apiBaseUrl, cityId))
            .header("Sec-WebSocket-Protocol", "$PROTOCOL, $ticket")
            .build()
        val socket = client.newWebSocket(
            request,
            object : WebSocketListener() {
                private var done = false

                private fun finish(code: Int) {
                    synchronized(this) {
                        if (done) return
                        done = true
                    }
                    listener.onClosed(code)
                }

                override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()

                override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(text)

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(NORMAL_CLOSE, null)
                    finish(code)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = finish(code)

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = finish(ABNORMAL_CLOSE)
            },
        )
        return object : RealtimeSocket {
            override fun close() {
                socket.close(NORMAL_CLOSE, null)
            }

            override fun send(text: String): Boolean = socket.send(text)
        }
    }

    companion object {
        const val PROTOCOL = "minya.v1"
        private const val PING_SECONDS = 25L
        private const val NORMAL_CLOSE = 1000
        private const val ABNORMAL_CLOSE = 1006

        /** http becomes ws and https becomes wss; the city id is the only path part added. */
        fun realtimeUrl(apiBaseUrl: String, cityId: String): String {
            val base = apiBaseUrl.trim().trimEnd('/')
            val ws = when {
                base.startsWith("https://", ignoreCase = true) -> "wss://" + base.substring(8)
                base.startsWith("http://", ignoreCase = true) -> "ws://" + base.substring(7)
                else -> base
            }
            val safeCity = java.net.URLEncoder.encode(cityId, Charsets.UTF_8.name()).replace("+", "%20")
            return "$ws/v1/realtime/$safeCity"
        }
    }
}

/**
 * The customer's live link for one order: gets a ticket, opens the socket, turns frames into
 * [TrackingUpdate]s and reconnects by the protocol's client rules. Event ids already seen are dropped.
 */
class MinyaCourierTracker(
    private val tickets: RealtimeTicketSource,
    private val opener: RealtimeSocketOpener,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val random: () -> Double = Math::random,
) : CourierTracker {

    private sealed interface SocketEvent {
        data object Open : SocketEvent
        data class Message(val text: String) : SocketEvent
        data class Closed(val code: Int) : SocketEvent
    }

    override fun track(orderId: String): Flow<TrackingUpdate> = channelFlow {
        val seenEvents = LinkedHashSet<String>()
        var attempt = 0
        var extraWaitMs = 0L

        suspend fun waitBeforeRetry() {
            val wait = extraWaitMs + ReconnectPolicy.delayMs(attempt, random())
            attempt++
            extraWaitMs = 0
            delay(wait)
        }

        while (true) {
            send(TrackingUpdate.Link(TrackingLink.CONNECTING))
            val ticketResult = tickets.ticketFor(orderId)
            val ticket = ticketResult.getOrNull()
            if (ticket == null) {
                when (ticketResult.exceptionOrNull()) {
                    is ApiError.NotFound, is ApiError.Unauthenticated, is ApiError.NotConfigured -> {
                        // Not this customer's live order (any more), or signed out: nothing to retry.
                        send(TrackingUpdate.Link(TrackingLink.UNAVAILABLE))
                        return@channelFlow
                    }
                    is ApiError.RateLimited -> {
                        val after = (ticketResult.exceptionOrNull() as ApiError.RateLimited).retryAfterSeconds
                        extraWaitMs = (after ?: 0).coerceIn(0, 300) * 1000L
                    }
                    else -> Unit
                }
                send(TrackingUpdate.Link(TrackingLink.DOWN))
                waitBeforeRetry()
                continue
            }

            val events = Channel<SocketEvent>(Channel.UNLIMITED)
            val socket = opener.open(
                ticket.cityId,
                ticket.ticket,
                object : RealtimeSocketListener {
                    override fun onOpen() {
                        events.trySend(SocketEvent.Open)
                    }

                    override fun onMessage(text: String) {
                        events.trySend(SocketEvent.Message(text))
                    }

                    override fun onClosed(code: Int) {
                        events.trySend(SocketEvent.Closed(code))
                    }
                },
            )
            var openedAt: Long? = null
            var closeCode = ABNORMAL
            try {
                for (event in events) {
                    when (event) {
                        SocketEvent.Open -> {
                            openedAt = nowMs()
                            send(TrackingUpdate.Link(TrackingLink.LIVE))
                        }
                        is SocketEvent.Message -> when (val frame = RealtimeFrames.parseCustomerFrame(event.text)) {
                            is CustomerFrame.Courier -> send(TrackingUpdate.Positions(frame.fixes, nowMs()))
                            is CustomerFrame.Lost -> send(TrackingUpdate.Lost(frame.atMs))
                            is CustomerFrame.Event -> {
                                // Scoped by the hub to this order; checked again so nothing else can slip in.
                                if (frame.orderId == orderId && seenEvents.add(frame.id)) {
                                    if (seenEvents.size > KNOWN_EVENTS) seenEvents.remove(seenEvents.first())
                                    send(TrackingUpdate.OrderChanged(frame.id, frame.version))
                                }
                            }
                            null -> Unit
                        }
                        is SocketEvent.Closed -> {
                            closeCode = event.code
                            break
                        }
                    }
                }
            } finally {
                socket.close()
                events.close()
            }

            val opened = openedAt
            if (opened != null && nowMs() - opened >= ReconnectPolicy.STABLE_AFTER_MS) attempt = 0
            when (val next = ReconnectPolicy.afterClose(closeCode)) {
                AfterClose.Stop -> {
                    send(TrackingUpdate.Link(TrackingLink.REPLACED))
                    return@channelFlow
                }
                is AfterClose.Retry -> {
                    if (next.resetAttempts) attempt = 0
                    extraWaitMs = next.minWaitMs
                    send(TrackingUpdate.Link(TrackingLink.DOWN))
                    waitBeforeRetry()
                }
            }
        }
    }.buffer(Channel.UNLIMITED)

    private companion object {
        const val ABNORMAL = 1006
        const val KNOWN_EVENTS = 200
    }
}
