package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.courier.CourierLink
import com.minyadelivery.core.domain.courier.CourierLinkEvent
import com.minyadelivery.core.domain.courier.LocationCadence
import com.minyadelivery.core.domain.tracking.AfterClose
import com.minyadelivery.core.domain.tracking.ReconnectPolicy
import com.minyadelivery.core.domain.tracking.TrackingLink
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.channelFlow

/** A courier's ticket: `POST /v1/realtime/ticket` with no order. 404 means no open shift. */
fun interface CourierTicketSource {
    suspend fun ticket(): Result<RealtimeTicket>
}

class ApiCourierTicketSource(private val apiClient: MinyaApiClient) : CourierTicketSource {
    override suspend fun ticket(): Result<RealtimeTicket> =
        apiClient.post("/v1/realtime/ticket", "{}").mapCatching { raw -> parseTicket(raw) }
}

/**
 * The courier's socket for one shift: gets a ticket, opens the socket, reports `cfg` and `evt`,
 * and reconnects by the protocol's client rules. Only one [events] collector at a time.
 */
class MinyaCourierLink(
    private val tickets: CourierTicketSource,
    private val opener: RealtimeSocketOpener,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val random: () -> Double = Math::random,
) : CourierLink {
    private val open = AtomicReference<RealtimeSocket?>(null)

    override fun send(frame: String): Boolean = open.get()?.send(frame) ?: false

    private sealed interface SocketEvent {
        data object Open : SocketEvent
        data class Message(val text: String) : SocketEvent
        data class Closed(val code: Int) : SocketEvent
    }

    override fun events(): Flow<CourierLinkEvent> = channelFlow {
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
            send(CourierLinkEvent.Link(TrackingLink.CONNECTING))
            val ticketResult = tickets.ticket()
            val ticket = ticketResult.getOrNull()
            if (ticket == null) {
                when (val error = ticketResult.exceptionOrNull()) {
                    is ApiError.NotFound, is ApiError.Unauthenticated, is ApiError.NotConfigured -> {
                        // No open shift any more, or signed out.
                        send(CourierLinkEvent.Link(TrackingLink.UNAVAILABLE))
                        return@channelFlow
                    }
                    is ApiError.RateLimited -> extraWaitMs = (error.retryAfterSeconds ?: 0).coerceIn(0, 300) * 1000L
                    else -> Unit
                }
                send(CourierLinkEvent.Link(TrackingLink.DOWN))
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
                            open.set(socket)
                            send(CourierLinkEvent.Link(TrackingLink.LIVE))
                        }
                        is SocketEvent.Message -> when (val frame = RealtimeFrames.parseCourierHubFrame(event.text)) {
                            is CourierHubFrame.Config -> send(
                                CourierLinkEvent.Cadence(
                                    LocationCadence(frame.busyMs, frame.freeMs, frame.idleMs, frame.sampleMs),
                                ),
                            )
                            is CourierHubFrame.Event -> if (seenEvents.add(frame.id)) {
                                if (seenEvents.size > KNOWN_EVENTS) seenEvents.remove(seenEvents.first())
                                send(CourierLinkEvent.OrderChanged(frame.orderId, frame.version))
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
                open.compareAndSet(socket, null)
                socket.close()
                events.close()
            }

            val opened = openedAt
            if (opened != null && nowMs() - opened >= ReconnectPolicy.STABLE_AFTER_MS) attempt = 0
            when (val next = ReconnectPolicy.afterClose(closeCode)) {
                AfterClose.Stop -> {
                    // This courier signed in on another phone.
                    send(CourierLinkEvent.Link(TrackingLink.REPLACED))
                    return@channelFlow
                }
                is AfterClose.Retry -> {
                    if (next.resetAttempts) attempt = 0
                    extraWaitMs = next.minWaitMs
                    send(CourierLinkEvent.Link(TrackingLink.DOWN))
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
