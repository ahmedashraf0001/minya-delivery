package com.minyadelivery.courier

import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierApi
import com.minyadelivery.core.domain.courier.CourierCommandPayload
import com.minyadelivery.core.domain.courier.CourierCurrent
import com.minyadelivery.core.domain.courier.CourierLink
import com.minyadelivery.core.domain.courier.CourierLinkEvent
import com.minyadelivery.core.domain.courier.CourierLocationBatcher
import com.minyadelivery.core.domain.courier.CourierOffer
import com.minyadelivery.core.domain.courier.CourierOrder
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.CourierShift
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.TrackingLink
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

enum class CourierPhase { LOADING, OFF_SHIFT, ON_SHIFT }

/** What is being sent right now; buttons stay disabled meanwhile. */
enum class CourierPending { START_SHIFT, END_SHIFT, COMMAND, PHOTO }

/** The last thing that went wrong, shown once in a banner. */
sealed interface CourierProblem {
    data object Offline : CourierProblem
    data object Server : CourierProblem
    data object LoadFailed : CourierProblem

    /** The order changed meanwhile; the screen was refreshed. */
    data object Stale : CourierProblem
    data object OfferGone : CourierProblem
    data object PhotoFailed : CourierProblem
    data object EndShiftWithOrder : CourierProblem
    data object Inactive : CourierProblem
    data class RateLimited(val seconds: Int?) : CourierProblem
    data class Refused(val reason: String) : CourierProblem
}

/** A compressed photo ready to upload. [localId] lets a retry reuse an upload that already finished. */
class CourierPhoto(val localId: String, val bytes: ByteArray, val contentType: String = "image/jpeg")

data class CourierWorkState(
    val phase: CourierPhase = CourierPhase.LOADING,
    val shift: CourierShift? = null,
    val offer: CourierOffer? = null,
    val order: CourierOrder? = null,
    val link: TrackingLink? = null,
    val pending: CourierPending? = null,
    val problem: CourierProblem? = null,
    /** The phone's own recent positions, oldest first. */
    val fixes: List<CourierFix> = emptyList(),
    val fixesVersion: Int = 0,
)

/**
 * The courier's shift, offer and active order, shared by the screens and the location service.
 *
 * While a shift is open it keeps the courier's socket open, sends `loc` frames at the hub's
 * cadence, and refetches `GET /v1/courier/current` on every order event and on a slow timer as a
 * fallback. Every command keeps its idempotency key until it gets an answer, so a retry after a
 * lost answer is safe. Buttons come from `allowed_actions` only.
 */
class CourierWork(
    private val api: CourierApi,
    private val link: CourierLink,
    private val scope: CoroutineScope,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val newKey: () -> String = { UUID.randomUUID().toString() },
    private val pollMs: Long = POLL_MS,
    private val livePollMs: Long = LIVE_POLL_MS,
) {
    private val _state = MutableStateFlow(CourierWorkState())
    val state: StateFlow<CourierWorkState> = _state.asStateFlow()

    private val batcher = CourierLocationBatcher()
    private val batcherLock = Mutex()
    private val refreshLock = Mutex()
    private val commandKeys = HashMap<String, String>()
    private val uploadedPaths = HashMap<String, String>()
    private var liveJob: Job? = null

    fun refresh(): Job = scope.launch { refreshNow() }

    suspend fun refreshNow(): Boolean = refreshLock.withLock {
        val result = api.current()
        result.onSuccess { apply(it) }
        result.onFailure { error ->
            if (_state.value.phase == CourierPhase.LOADING) {
                _state.update { it.copy(problem = problemFor(error) ?: CourierProblem.LoadFailed) }
            }
        }
        result.isSuccess
    }

    fun clearProblem() {
        _state.update { it.copy(problem = null) }
    }

    fun startShift(): Job = runPending(CourierPending.START_SHIFT) {
        val result = api.startShift()
        val error = result.exceptionOrNull()
        when {
            error == null -> Unit
            error is ApiError.GuardFailed && error.reason == "shift_already_open" -> Unit
            error is ApiError.GuardFailed && error.reason == "courier_inactive" -> report(CourierProblem.Inactive)
            else -> report(problemFor(error))
        }
        refreshNow()
    }

    fun endShift(): Job = runPending(CourierPending.END_SHIFT) {
        if (_state.value.order != null) {
            report(CourierProblem.EndShiftWithOrder)
            return@runPending
        }
        val error = api.endShift().exceptionOrNull()
        when {
            error == null -> Unit
            error is ApiError.GuardFailed && error.reason == "no_open_shift" -> Unit
            error is ApiError.GuardFailed -> report(CourierProblem.EndShiftWithOrder)
            else -> report(problemFor(error))
        }
        refreshNow()
    }

    fun acceptOffer(): Job = offerCommand(CourierAction.ACCEPT_OFFER)

    fun declineOffer(): Job = offerCommand(CourierAction.DECLINE_OFFER)

    /** The current step's plain button: arrive at the shop, start delivery, arrive at the customer. */
    fun stepAction(action: CourierAction): Job = runPending(CourierPending.COMMAND) {
        val order = _state.value.order ?: return@runPending
        orderCommand(order, action, CourierCommandPayload())
    }

    fun enterPrice(quotedPiastres: Long, photo: CourierPhoto?): Job = runPending(CourierPending.COMMAND) {
        val order = _state.value.order ?: return@runPending
        if (quotedPiastres <= 0L) return@runPending
        val path = photo?.let { upload(order, CourierPhotoKind.PRICE, it) ?: return@runPending }
        orderCommand(
            order,
            CourierAction.ENTER_PRICE,
            CourierCommandPayload(quotedPricePiastres = quotedPiastres, priceAttachmentPath = path),
        )
    }

    fun markPurchased(receipt: CourierPhoto): Job = runPending(CourierPending.COMMAND) {
        val order = _state.value.order ?: return@runPending
        val path = upload(order, CourierPhotoKind.RECEIPT, receipt) ?: return@runPending
        orderCommand(order, CourierAction.MARK_PURCHASED, CourierCommandPayload(receiptAttachmentPath = path))
    }

    /** Hands the order over for exactly the amount the server asks for. */
    fun markDelivered(): Job = runPending(CourierPending.COMMAND) {
        val order = _state.value.order ?: return@runPending
        val due = order.amountDuePiastres ?: return@runPending
        orderCommand(order, CourierAction.MARK_DELIVERED, CourierCommandPayload(collectedPiastres = due))
    }

    /** A new position from the phone. */
    fun onFix(fix: CourierFix) {
        _state.update { s ->
            val kept = (s.fixes + fix)
                .filter { fix.atMs - it.atMs <= KEEP_FIXES_MS }
                .takeLast(MAX_FIXES)
            s.copy(fixes = kept, fixesVersion = s.fixesVersion + 1)
        }
        scope.launch { batcherLock.withLock { batcher.add(fix) } }
    }

    private fun offerCommand(action: CourierAction): Job = runPending(CourierPending.COMMAND) {
        val offer = _state.value.offer ?: return@runPending
        val result = send(offer.orderId, action, offer.version, CourierCommandPayload())
        result.onFailure { error ->
            when (error) {
                is ApiError.VersionConflict, is ApiError.TransitionNotAllowed, is ApiError.NotFound,
                is ApiError.GuardFailed,
                -> report(CourierProblem.OfferGone)
                else -> report(problemFor(error))
            }
        }
        refreshNow()
    }

    private suspend fun orderCommand(order: CourierOrder, action: CourierAction, payload: CourierCommandPayload) {
        val result = send(order.id, action, order.version, payload)
        result.onFailure { error ->
            when (error) {
                is ApiError.VersionConflict, is ApiError.TransitionNotAllowed, is ApiError.NotFound ->
                    report(CourierProblem.Stale)
                is ApiError.GuardFailed -> report(CourierProblem.Refused(error.reason))
                else -> report(problemFor(error))
            }
        }
        if (result.isSuccess) sendLocationNow()
        refreshNow()
    }

    /** One idempotency key per command, payload included, kept until the server answers. */
    private suspend fun send(orderId: String, action: CourierAction, version: Int, payload: CourierCommandPayload) =
        run {
            val id = "$orderId|${action.wireValue}|$version|$payload"
            val key = commandKeys.getOrPut(id) { newKey() }
            val result = api.sendCommand(orderId, key, action, version, payload)
            val error = result.exceptionOrNull()
            if (error != ApiError.Offline && error != ApiError.Timeout && error !is ApiError.ServerInternal) {
                commandKeys.remove(id)
            }
            result
        }

    private suspend fun upload(order: CourierOrder, kind: CourierPhotoKind, photo: CourierPhoto): String? {
        val cacheKey = "${order.id}|${kind.wireValue}|${photo.localId}"
        uploadedPaths[cacheKey]?.let { return it }
        val slot = api.createUploadSlot(order.id, kind, photo.contentType, photo.bytes.size.toLong())
        val slotValue = slot.getOrNull()
        if (slotValue == null) {
            val error = slot.exceptionOrNull()
            when (error) {
                is ApiError.TransitionNotAllowed, is ApiError.NotFound -> {
                    report(CourierProblem.Stale)
                    refreshNow()
                }
                is ApiError.RateLimited, ApiError.Offline, ApiError.Timeout -> report(problemFor(error))
                else -> report(CourierProblem.PhotoFailed)
            }
            return null
        }
        val put = api.uploadPhotoBytes(slotValue.uploadUrl, photo.contentType, photo.bytes)
        if (put.isFailure) {
            val error = put.exceptionOrNull()
            report(if (error == ApiError.Offline || error == ApiError.Timeout) CourierProblem.Offline else CourierProblem.PhotoFailed)
            return null
        }
        uploadedPaths[cacheKey] = slotValue.path
        return slotValue.path
    }

    private fun runPending(kind: CourierPending, block: suspend () -> Unit): Job = scope.launch {
        if (_state.value.pending != null) return@launch
        _state.update { it.copy(pending = kind, problem = null) }
        try {
            block()
        } finally {
            _state.update { it.copy(pending = null) }
        }
    }

    private fun report(problem: CourierProblem?) {
        if (problem != null) _state.update { it.copy(problem = problem) }
    }

    private fun apply(current: CourierCurrent) {
        val phase = if (current.shift != null) CourierPhase.ON_SHIFT else CourierPhase.OFF_SHIFT
        _state.update {
            it.copy(
                phase = phase,
                shift = current.shift,
                offer = current.offer.takeIf { current.order == null },
                order = current.order,
                problem = it.problem.takeUnless { p -> p == CourierProblem.LoadFailed },
            )
        }
        if (phase == CourierPhase.ON_SHIFT) ensureLive() else stopLive()
    }

    private fun ensureLive() {
        if (liveJob?.isActive == true) return
        liveJob = scope.launch {
            launch {
                link.events().collect { event ->
                    when (event) {
                        is CourierLinkEvent.Link -> {
                            _state.update { it.copy(link = event.link) }
                            when (event.link) {
                                TrackingLink.LIVE -> {
                                    batcherLock.withLock { batcher.resetSequence() }
                                    sendLocationNow()
                                    refreshNow()
                                }
                                TrackingLink.UNAVAILABLE -> refreshNow()
                                else -> Unit
                            }
                        }
                        is CourierLinkEvent.Cadence -> batcherLock.withLock { batcher.updateCadence(event.cadence) }
                        is CourierLinkEvent.OrderChanged -> refreshNow()
                    }
                }
            }
            launch {
                while (isActive) {
                    delay(SEND_TICK_MS)
                    val busy = _state.value.order != null
                    val frame = batcherLock.withLock { batcher.frameIfDue(nowMs(), busy) }
                    if (frame != null) link.send(frame.json)
                }
            }
            launch {
                while (isActive) {
                    delay(if (_state.value.link == TrackingLink.LIVE) livePollMs else pollMs)
                    refreshNow()
                }
            }
        }
    }

    private suspend fun sendLocationNow() {
        val busy = _state.value.order != null
        val frame = batcherLock.withLock { batcher.frameNow(nowMs(), busy) }
        if (frame != null) link.send(frame.json)
    }

    private fun stopLive() {
        liveJob?.cancel()
        liveJob = null
        _state.update { it.copy(link = null) }
    }

    /** Stops everything for this user (sign-out). */
    fun close() {
        stopLive()
        commandKeys.clear()
        uploadedPaths.clear()
        _state.value = CourierWorkState()
    }

    companion object {
        const val POLL_MS = 15_000L
        const val LIVE_POLL_MS = 60_000L
        const val SEND_TICK_MS = 1_000L
        const val KEEP_FIXES_MS = 90_000L
        const val MAX_FIXES = 60

        fun problemFor(error: Throwable?): CourierProblem? = when (error) {
            null -> null
            ApiError.Offline, ApiError.Timeout -> CourierProblem.Offline
            is ApiError.RateLimited -> CourierProblem.RateLimited(error.retryAfterSeconds)
            is ApiError.GuardFailed -> CourierProblem.Refused(error.reason)
            else -> CourierProblem.Server
        }
    }
}
