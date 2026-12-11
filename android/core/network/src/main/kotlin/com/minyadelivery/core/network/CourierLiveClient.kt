package com.minyadelivery.core.network

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierLive
import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.PointBuffer
import com.minyadelivery.core.domain.SendIntervals
import kotlin.math.roundToLong
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ProducerScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient

/**
 * The courier's one socket: docs/REALTIME_PROTOCOL.md, "Courier to hub" and "Client rules". Positions wait in
 * a buffer of the newest 20 and go out when the socket is open; a frame that cannot be queued is kept.
 */
class CourierLiveClient internal constructor(
    private val getTicket: suspend () -> Result<LiveTicketDto>,
    private val sockets: LiveSockets,
    private val nowMs: () -> Long,
    private val random: Random,
) : CourierLive {

    constructor(apiClient: MinyaApiClient, httpClient: OkHttpClient, config: ApiConfig) : this(
        getTicket = {
            apiClient.post("/v1/realtime/ticket", "{}").mapCatching { networkJson.decodeFromString<LiveTicketDto>(it) }
        },
        sockets = OkHttpLiveSockets(httpClient, config),
        nowMs = { System.nanoTime() / 1_000_000 },
        random = Random.Default,
    )

    private enum class After { RETRY, NEW_TICKET, WAIT_LONG, STOP }

    private val buffer = PointBuffer(MAX_POINTS)
    private val lock = Any()
    private var connection: LiveConnection? = null
    private var sequence = 0L
    @Volatile private var isBusy: () -> Boolean = { false }

    /** Points not sent yet, for the screen and the tests. */
    val unsent: Int get() = buffer.size

    override fun send(fix: LocationFix) {
        buffer.add(fix)
        flush()
    }

    override fun connect(busy: () -> Boolean): Flow<CourierLiveEvent> = channelFlow {
        isBusy = busy
        var attempt = 0
        val seenEvents = LinkedHashSet<String>()
        try {
            while (true) {
                var openedAt = NEVER
                val after = session(seenEvents) { openedAt = nowMs() }
                synchronized(lock) { connection = null }
                send(CourierLiveEvent.Connection(up = false))
                if (after == After.STOP) return@channelFlow
                if (openedAt != NEVER && nowMs() - openedAt >= STABLE_AFTER_MS) attempt = 0
                val longest = (FIRST_WAIT_MS shl attempt).coerceAtMost(LONGEST_WAIT_MS)
                attempt = (attempt + 1).coerceAtMost(10)
                delay((if (after == After.WAIT_LONG) SLOW_WAIT_MS else 0L) + random.nextLong(longest + 1))
            }
        } finally {
            synchronized(lock) { connection = null }
        }
    }

    private suspend fun ProducerScope<CourierLiveEvent>.session(
        seenEvents: LinkedHashSet<String>,
        onOpen: () -> Unit,
    ): After {
        val ticket = getTicket().getOrElse { err ->
            if (err is CancellationException) throw err
            // Not a courier, or not allowed any more: trying again will not help.
            return if (err is ApiError.TransitionNotAllowed || err is ApiError.Unauthenticated) After.STOP else After.RETRY
        }
        val events = Channel<SocketEvent>(Channel.UNLIMITED)
        sockets.open(ticket) { events.trySend(it) }.use { socket ->
            for (event in events) {
                when (event) {
                    SocketEvent.Opened -> {
                        onOpen()
                        synchronized(lock) { connection = socket }
                        send(CourierLiveEvent.Connection(up = true))
                        flush()
                    }
                    is SocketEvent.Text -> parse(event.text, seenEvents)?.let { send(it) }
                    is SocketEvent.Closed -> return when (event.code) {
                        REPLACED -> After.STOP
                        INVALID, FLOOD -> After.WAIT_LONG
                        SESSION_OVER -> After.NEW_TICKET
                        else -> After.RETRY
                    }
                }
            }
        }
        return After.RETRY
    }

    private fun flush() = synchronized(lock) {
        val socket = connection ?: return@synchronized
        val points = buffer.drain()
        if (points.isEmpty()) return@synchronized
        sequence += 1
        if (!socket.send(frameOf(sequence, points, isBusy()))) buffer.restore(points)
    }

    private fun parse(text: String, seenEvents: LinkedHashSet<String>): CourierLiveEvent? = runCatching {
        val frame = networkJson.parseToJsonElement(text) as JsonObject
        when (frame.getValue("t").jsonPrimitive.content) {
            "cfg" -> {
                val ivl = frame.getValue("ivl").jsonObject
                CourierLiveEvent.Config(
                    SendIntervals(
                        busyMs = ivl.getValue("busy").jsonPrimitive.long,
                        freeMs = ivl.getValue("free").jsonPrimitive.long,
                        idleMs = ivl.getValue("idle").jsonPrimitive.long,
                    ),
                )
            }
            "evt" -> {
                val isNew = seenEvents.add(frame.getValue("id").jsonPrimitive.content)
                if (seenEvents.size > REMEMBERED_EVENTS) seenEvents.remove(seenEvents.first())
                if (isNew) {
                    CourierLiveEvent.OrderChanged(frame.getValue("o").jsonPrimitive.content, frame.getValue("v").jsonPrimitive.int)
                } else {
                    null
                }
            }
            else -> null
        }
    }.getOrNull()

    internal companion object {
        const val MAX_POINTS = 20
        private const val NEVER = Long.MIN_VALUE
        private const val FIRST_WAIT_MS = 4_000L
        private const val LONGEST_WAIT_MS = 30_000L
        private const val STABLE_AFTER_MS = 30_000L
        private const val SLOW_WAIT_MS = 60_000L
        private const val REMEMBERED_EVENTS = 200
        private const val REPLACED = 4001
        private const val INVALID = 4002
        private const val SESSION_OVER = 4003
        private const val FLOOD = 4008

        /** `{"t":"loc","s","ts","st","p":[[dt, lat×1e6, lng×1e6, bearing, speed dm/s, accuracy m]]}`. */
        fun frameOf(sequence: Long, points: List<LocationFix>, busy: Boolean): String {
            val ts = points.first().atMs
            return buildJsonObject {
                put("t", "loc")
                put("s", sequence)
                put("ts", ts)
                put("st", if (busy) "busy" else "free")
                put(
                    "p",
                    buildJsonArray {
                        points.forEach { fix ->
                            add(
                                buildJsonArray {
                                    add(JsonPrimitive(fix.atMs - ts))
                                    add(JsonPrimitive((fix.point.lat * 1e6).roundToLong()))
                                    add(JsonPrimitive((fix.point.lng * 1e6).roundToLong()))
                                    add(JsonPrimitive(((fix.bearingDeg % 360 + 360) % 360).toLong()))
                                    add(JsonPrimitive((fix.speedMs * 10).roundToLong()))
                                    add(JsonPrimitive(fix.accuracyM.roundToLong()))
                                },
                            )
                        }
                    },
                )
            }.toString()
        }
    }
}
