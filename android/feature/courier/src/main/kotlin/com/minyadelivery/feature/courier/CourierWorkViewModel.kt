package com.minyadelivery.feature.courier

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.ShopSuggestions
import com.minyadelivery.core.domain.offerSecondsLeft
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.distanceM
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

enum class ShiftState { OFF, STARTING, ON, ENDING }

/** What happened to a shop the courier tried to put on the map. */
enum class ShopNotice { ADDED, ALREADY_THERE, NO_POSITION, OUTSIDE_TOWN, FAILED }

enum class CourierNotice {
    OFFLINE,
    OFFER_EXPIRED,
    OFFER_TAKEN,
    /** The server refused the purchase: the customer has not agreed to the price yet. */
    PRICE_NOT_APPROVED,
    SHIFT_HAS_ORDER,
    INACTIVE,
    RECEIPT_REQUIRED,
    PHOTO_FAILED,
    CHANGED_ON_SERVER,
    FAILED,
}

/** The order just handed over and the money collected, shown for a moment. [seq] tells two equal ones apart. */
data class Delivered(val piastres: Long, val seq: Int)

data class CourierWorkUiState(
    val shift: ShiftState = ShiftState.OFF,
    val offer: CourierOffer? = null,
    val order: CourierOrder? = null,
    val secondsLeft: Int = 0,
    /** Waiting for the server's answer to this action. */
    val sending: CourierAction? = null,
    /** The last press could not reach the server; it is sent again by itself (shown as waiting to send). */
    val queued: Boolean = false,
    val notice: CourierNotice? = null,
    val delivered: Delivered? = null,
    val receiptPath: String? = null,
    val uploadingReceipt: Boolean = false,
    val trip: CourierTrip? = null,
    val minutesLeft: Int? = null,
    /** Changes with every new position, which wakes the map. */
    val revision: Int = 0,
    /** Every shop of the town, drawn as dots. */
    val shops: List<ShopPlace> = emptyList(),
    /** Where to buy for the offer or the order being carried; null while loading or when it failed. */
    val suggestions: ShopSuggestions? = null,
    /** A suggestions request is on its way. */
    val suggesting: Boolean = false,
    /** Customers' photos as downloaded, by order id. */
    val faces: Map<String, ByteArray> = emptyMap(),
    val addingShop: Boolean = false,
    val shopNotice: ShopNotice? = null,
    /** Where the courier said they bought, for one order. */
    val boughtAt: BoughtAt? = null,
    /** The customer owes a fine on the order that just ended; null once collected or put off. */
    val fineDue: FineDue? = null,
    val collectingFine: Boolean = false,
)

/** Where the customer gave their answer on the price when the courier records it for them. */
enum class AnswerChannel(val wire: String) { PHONE("phone"), WHATSAPP("whatsapp") }

/** A fine the customer owes on an order that ended; the courier collects it. */
data class FineDue(val orderId: String, val amountPiastres: Long)

/** [name] is null while it is being saved. */
data class BoughtAt(val orderId: String, val name: String?)

/**
 * The courier's work on shift: start and end, the offer with its countdown, and the order step by step.
 * Every press keeps its idempotency key until the server answers, so a retry never does the work twice.
 */
class CourierWorkViewModel(
    private val api: CourierApi,
    private val session: CourierSession,
    private val streets: suspend () -> StreetRouter,
    /** Wall clock, epoch ms (the offer's expiry is server wall time). */
    private val nowMs: () -> Long = System::currentTimeMillis,
    /** A steady clock for movement on the map. */
    val steadyClockMs: () -> Long,
    private val routing: CoroutineDispatcher = Dispatchers.Default,
    private val pollMs: Long = POLL_MS,
    /** Called when the shift starts or ends, to run or stop the location service. */
    private val onShiftChanged: (Boolean) -> Unit = {},
) : ViewModel() {

    private data class Press(val action: CourierAction, val orderId: String, val version: Int, val payload: Map<String, Any>) {
        val key: String = UUID.randomUUID().toString()
    }

    val motion = CourierMotion()

    private val _uiState = MutableStateFlow(CourierWorkUiState())
    val uiState: StateFlow<CourierWorkUiState> = _uiState.asStateFlow()

    private var press: Press? = null
    private var skewMs = 0L
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var working: Job? = null
    private var planning: Job? = null
    private var noRoute: Pair<GeoPoint, GeoPoint>? = null
    private var speedKmh = COURIER_SPEED_KMH
    private var suggestedFor: String? = null
    private val faceTried = mutableSetOf<String>()
    private var deliveredCount = 0
    /** Orders whose fine the courier put off with «بعدين» or collected. */
    private val finesLater = mutableSetOf<String>()
    /** Fines still due on orders this courier carried, as last read; read at the shift's start and when an order ends. */
    private var owed: List<FineDue> = emptyList()
    private var finesRead = false

    init {
        viewModelScope.launch { motion.streets = streets() }
        // A notice is old news after a few seconds; the offline one goes when the net is back.
        viewModelScope.launch {
            _uiState.map { it.notice }.distinctUntilChanged().collectLatest { shown ->
                if (shown == null || shown == CourierNotice.OFFLINE) return@collectLatest
                delay(NOTICE_MS)
                _uiState.update { if (it.notice == shown) it.copy(notice = null) else it }
            }
        }
        viewModelScope.launch {
            _uiState.map { it.delivered }.distinctUntilChanged().collectLatest { shown ->
                if (shown == null) return@collectLatest
                delay(DELIVERED_MS)
                _uiState.update { if (it.delivered == shown) it.copy(delivered = null) else it }
            }
        }
        viewModelScope.launch { session.orderChanges.collect { wake.trySend(Unit) } }
        viewModelScope.launch { session.connected.collect { up -> if (up) wake.trySend(Unit) } }
        viewModelScope.launch {
            session.position.collect { fix ->
                if (fix == null) return@collect
                motion.add(listOf(CourierSample(fix.atMs, fix.point, fix.bearingDeg, fix.speedMs)), steadyClockMs())
                _uiState.update { it.copy(revision = it.revision + 1) }
                replanIfNeeded(fix.point)
            }
        }
    }

    fun startShift() {
        if (_uiState.value.shift != ShiftState.OFF) return
        _uiState.update { it.copy(shift = ShiftState.STARTING, notice = null) }
        viewModelScope.launch {
            val result = api.startShift()
            val error = result.exceptionOrNull()
            val alreadyOpen = error is ApiError.GuardFailed && error.reason.contains("shift_already_open")
            if (result.isSuccess || alreadyOpen) {
                onShift()
            } else {
                _uiState.update {
                    it.copy(shift = ShiftState.OFF, notice = if (isInactive(error)) CourierNotice.INACTIVE else noticeOf(error))
                }
            }
        }
    }

    /** The app opened while a shift is already running (the service survived). */
    fun resumeShift() {
        if (_uiState.value.shift == ShiftState.OFF) onShift()
    }

    fun endShift() {
        val state = _uiState.value
        if (state.shift != ShiftState.ON) return
        if (state.order != null) {
            _uiState.update { it.copy(notice = CourierNotice.SHIFT_HAS_ORDER) }
            return
        }
        _uiState.update { it.copy(shift = ShiftState.ENDING, notice = null) }
        viewModelScope.launch {
            val result = api.endShift()
            val error = result.exceptionOrNull()
            val noneOpen = error is ApiError.GuardFailed && error.reason.contains("no_open_shift")
            if (result.isSuccess || noneOpen) {
                // A press still waiting to be sent belongs to this shift; it must not block the next one.
                press = null
                working?.cancel()
                session.stop()
                session.busy = false
                onShiftChanged(false)
                _uiState.value = CourierWorkUiState()
            } else {
                val notice = if (error is ApiError.GuardFailed) CourierNotice.SHIFT_HAS_ORDER else noticeOf(error)
                _uiState.update { it.copy(shift = ShiftState.ON, notice = notice) }
            }
        }
    }

    fun accept() = offerAction(CourierAction.ACCEPT_OFFER)

    fun decline() = offerAction(CourierAction.DECLINE_OFFER)

    /** The main button for a step that needs nothing typed. */
    fun go(action: CourierAction) {
        val order = _uiState.value.order ?: return
        send(Press(action, order.id, order.version, emptyMap()))
    }

    /**
     * How far the phone is from the stop this arrival button is about, when that is more than [ARRIVAL_FAR_M];
     * null when near, or when the position or the stop is not known. Only asks: the press is never blocked.
     */
    fun distanceIfFar(action: CourierAction): Int? {
        val order = _uiState.value.order ?: return null
        val stop = when (action) {
            CourierAction.ARRIVE_AT_SOURCE -> order.purchasePoint
            CourierAction.ARRIVE_AT_CUSTOMER -> order.addressPoint
            else -> null
        }
        return farFromStop(session.position.value?.point, stop)
    }

    fun enterPrice(piastres: Long) {
        val order = _uiState.value.order ?: return
        if (piastres <= 0) return
        send(Press(CourierAction.ENTER_PRICE, order.id, order.version, mapOf("quoted_price_piastres" to piastres)))
    }

    /** A resized JPEG of the receipt; it is uploaded at once and sent with the purchase. */
    fun attachReceipt(jpeg: ByteArray) {
        val order = _uiState.value.order ?: return
        _uiState.update { it.copy(uploadingReceipt = true, notice = null) }
        viewModelScope.launch {
            val path = api.createUploadSlot(order.id, JPEG, jpeg.size.toLong())
                .mapCatching { slot -> api.uploadPhotoBytes(slot.uploadUrl, JPEG, jpeg).getOrThrow(); slot.path }
            _uiState.update {
                it.copy(
                    uploadingReceipt = false,
                    receiptPath = path.getOrNull() ?: it.receiptPath,
                    notice = if (path.isFailure) CourierNotice.PHOTO_FAILED else null,
                )
            }
        }
    }

    fun purchase() {
        val state = _uiState.value
        val order = state.order ?: return
        if (order.waitsForPriceApproval) {
            _uiState.update { it.copy(notice = CourierNotice.PRICE_NOT_APPROVED) }
            return
        }
        val receipt = state.receiptPath
        if (receipt == null) {
            _uiState.update { it.copy(notice = CourierNotice.RECEIPT_REQUIRED) }
            return
        }
        send(Press(CourierAction.MARK_PURCHASED, order.id, order.version, mapOf("receipt_attachment_path" to receipt)))
    }

    fun deliver() {
        val order = _uiState.value.order ?: return
        val collected = order.amountDuePiastres ?: return
        send(Press(CourierAction.MARK_DELIVERED, order.id, order.version, mapOf("collected_piastres" to collected)))
    }

    /** The customer agreed to the price outside the app ([via]: on the phone or on WhatsApp); the courier records it. */
    fun customerApproved(via: AnswerChannel) = priceAnswer(CourierAction.APPROVE_PRICE, via)

    /** The customer refused the price on the phone; the order ends (the screen asks first). */
    fun customerRefusedByPhone() = priceAnswer(CourierAction.REJECT_PRICE, AnswerChannel.PHONE)

    private fun priceAnswer(action: CourierAction, via: AnswerChannel) {
        val order = _uiState.value.order ?: return
        if (action !in order.allowedActions) return
        send(Press(action, order.id, order.version, mapOf("by" to via.wire)))
    }

    /** The courier took the fine from the customer. */
    fun collectFine() {
        val due = _uiState.value.fineDue ?: return
        if (_uiState.value.collectingFine) return
        _uiState.update { it.copy(collectingFine = true, notice = null) }
        viewModelScope.launch {
            val result = api.collectFine(due.orderId)
            val error = result.exceptionOrNull()
            // Already settled by the office: nothing left to collect.
            val settled = error is ApiError.GuardFailed || error is ApiError.NotFound
            _uiState.update {
                if (result.isSuccess || settled) {
                    finesLater += due.orderId
                    it.copy(collectingFine = false, fineDue = null)
                } else {
                    it.copy(collectingFine = false, notice = noticeOf(error))
                }
            }
        }
    }

    /** «بعدين»: the card goes away; the fine stays due for the office. */
    fun fineLater() {
        val due = _uiState.value.fineDue ?: return
        finesLater += due.orderId
        _uiState.update { it.copy(fineDue = null) }
    }

    fun dismissNotice() = _uiState.update { it.copy(notice = null) }

    fun dismissShopNotice() = _uiState.update { it.copy(shopNotice = null) }

    /** The courier stands at a shop and puts it on the map at their own position. */
    fun addShop(name: String, category: ShopCategory) {
        if (_uiState.value.addingShop || name.trim().length < 2) return
        val here = session.position.value?.point
        if (here == null) {
            _uiState.update { it.copy(shopNotice = ShopNotice.NO_POSITION) }
            return
        }
        _uiState.update { it.copy(addingShop = true, shopNotice = null) }
        viewModelScope.launch {
            val before = _uiState.value.shops.size
            val result = api.addShop(name, category, here)
            val error = result.exceptionOrNull()
            if (result.isSuccess) loadShops()
            val notice = when {
                error == null -> if (_uiState.value.shops.size > before) ShopNotice.ADDED else ShopNotice.ALREADY_THERE
                error is ApiError.GuardFailed && error.reason.contains("outside_city") -> ShopNotice.OUTSIDE_TOWN
                else -> ShopNotice.FAILED
            }
            _uiState.update { it.copy(addingShop = false, shopNotice = notice) }
        }
    }

    /** The shops to offer for «اشتريت منين؟». */
    fun boughtAtShops(): List<ShopPlace> {
        val state = _uiState.value
        val order = state.order ?: return emptyList()
        val suggested = state.suggestions?.takeIf { it.orderId == order.id }?.shops?.map { it.shop }.orEmpty()
        return boughtAtChoices(session.position.value?.point, state.shops, suggested)
    }

    /**
     * Where the courier bought: a listed shop by [shopId], or a new one by [name] where the courier stands.
     * It teaches the shop list and never holds up the order: a failure only says so.
     */
    fun boughtAt(shopId: String?, name: String?) {
        val state = _uiState.value
        val order = state.order ?: return
        if (state.boughtAt?.let { it.orderId == order.id && it.name == null } == true) return
        val here = session.position.value?.point
        if (shopId == null) {
            if (name == null || name.trim().length < 2) return
            if (here == null) {
                _uiState.update { it.copy(shopNotice = ShopNotice.NO_POSITION) }
                return
            }
        }
        _uiState.update { it.copy(boughtAt = BoughtAt(order.id, null), shopNotice = null) }
        viewModelScope.launch {
            val result = api.recordPurchaseShop(order.id, shopId, name?.trim(), here)
            _uiState.update { s ->
                s.copy(
                    boughtAt = result.getOrNull()?.let { BoughtAt(order.id, it) },
                    shopNotice = if (result.isFailure) ShopNotice.FAILED else s.shopNotice,
                )
            }
            if (result.isSuccess && shopId == null) loadShops()
        }
    }

    /** The courier wants to pick the shop again. */
    fun changeBoughtAt() {
        _uiState.update { it.copy(boughtAt = null) }
    }

    /** Asks again where to buy (after a shop was added, or when the first answer failed). */
    fun refreshSuggestions() {
        suggestedFor = null
        loadExtras()
    }

    /** Tests only: ends the refresh loop, which otherwise runs for the whole shift. */
    internal fun stopForTest() {
        working?.cancel()
    }

    private fun offerAction(action: CourierAction) {
        val offer = _uiState.value.offer ?: return
        if (action !in offer.allowedActions) return
        send(Press(action, offer.orderId, offer.version, emptyMap()))
    }

    private fun onShift() {
        _uiState.update { it.copy(shift = ShiftState.ON) }
        session.start()
        onShiftChanged(true)
        if (working?.isActive == true) return
        working = viewModelScope.launch {
            launch { countdown() }
            launch { loadShops() }
            while (isActive) {
                retryPress()
                refresh()
                // The socket wakes us on news; without it the server is asked every 20 s.
                withTimeoutOrNull(if (session.connected.value) pollMs * 3 else pollMs) { wake.receive() }
            }
        }
    }

    private suspend fun refresh() {
        val current = api.current().getOrElse { error ->
            if (isNetwork(error)) _uiState.update { it.copy(notice = CourierNotice.OFFLINE) }
            return
        }
        skewMs = current.serverSkewMs
        val before = _uiState.value
        // An order that ended stays only for its fine; it is not work any more.
        val newOrder = current.order?.takeIf { !it.state.isTerminal }
        // An order that was in hand is gone (cancelled at the shop, refused price): its fine may be due now.
        if (!finesRead || (before.order != null && newOrder == null)) {
            api.dueFines().onSuccess { due ->
                finesRead = true
                owed = due.map { FineDue(it.orderId, it.amountPiastres) }
            }
        }
        val fineDue = fineDueOf(current.order) ?: owed.firstOrNull { it.orderId !in finesLater }
        session.busy = newOrder != null
        // Something new arrived: old news and the delivery thanks make way for it.
        val somethingNew = (current.offer != null && current.offer?.orderId != before.offer?.orderId) ||
            (newOrder != null && newOrder.id != before.order?.id)
        _uiState.update {
            it.copy(
                offer = current.offer,
                order = newOrder,
                delivered = if (current.offer != null || newOrder != null) null else it.delivered,
                secondsLeft = current.offer?.let { offer -> offerSecondsLeft(offer.expiresAtMs, nowMs(), skewMs) } ?: 0,
                notice = if (it.notice == CourierNotice.OFFLINE || somethingNew) null else it.notice,
                // A receipt belongs to one order's purchase only.
                receiptPath = if (newOrder?.id == before.order?.id && newOrder?.state == before.order?.state) it.receiptPath else null,
                fineDue = if (it.collectingFine) it.fineDue else fineDue,
            )
        }
        loadExtras()
        if (newOrder?.id != before.order?.id || newOrder?.state != before.order?.state) {
            noRoute = null
            _uiState.update { it.copy(trip = null, minutesLeft = null) }
            session.position.value?.point?.let(::replanIfNeeded)
        }
    }

    private suspend fun countdown() {
        while (true) {
            val offer = _uiState.value.offer
            if (offer != null) {
                val left = offerSecondsLeft(offer.expiresAtMs, nowMs(), skewMs)
                if (left <= 0 && _uiState.value.sending == null) {
                    _uiState.update { it.copy(offer = null, secondsLeft = 0, notice = CourierNotice.OFFER_EXPIRED) }
                    wake.trySend(Unit)
                } else {
                    _uiState.update { it.copy(secondsLeft = left) }
                }
            }
            delay(TICK_MS)
        }
    }

    private fun send(next: Press) {
        if (press != null) return
        press = next
        viewModelScope.launch { retryPress() }
    }

    private suspend fun retryPress() {
        val current = press ?: return
        if (_uiState.value.sending != null) return
        _uiState.update { it.copy(sending = current.action, notice = null) }
        val result = api.sendCommand(current.orderId, current.key, current.action, current.version, current.payload)
        val error = result.exceptionOrNull()
        when {
            error == null -> {
                press = null
                val collected = (current.payload["collected_piastres"] as? Long)?.takeIf { current.action == CourierAction.MARK_DELIVERED }
                _uiState.update {
                    it.copy(sending = null, queued = false, delivered = collected?.let { c -> Delivered(c, ++deliveredCount) } ?: it.delivered)
                }
                refresh()
            }
            isNetwork(error) -> {
                // Same key next time: the server does it once even if this press did reach it.
                _uiState.update { it.copy(sending = null, queued = true) }
            }
            else -> {
                press = null
                val notice = when {
                    error is ApiError.VersionConflict -> CourierNotice.CHANGED_ON_SERVER
                    error is ApiError.GuardFailed && error.reason.contains("price_not_approved") -> CourierNotice.PRICE_NOT_APPROVED
                    current.action == CourierAction.ACCEPT_OFFER -> CourierNotice.OFFER_TAKEN
                    else -> CourierNotice.FAILED
                }
                _uiState.update { it.copy(sending = null, queued = false, notice = notice) }
                refresh()
            }
        }
    }

    private fun replanIfNeeded(courier: GeoPoint) {
        val order = _uiState.value.order ?: return
        val stop = nextStopOf(order) ?: return
        val trip = _uiState.value.trip
        if (trip != null && trip.stop == stop && !trip.isLeftBy(courier)) {
            _uiState.update { it.copy(minutesLeft = CourierTrip.minutes(trip.remainingM(courier), speedKmh)) }
            return
        }
        if (planning?.isActive == true) return
        noRoute?.let { (from, to) -> if (to == stop && distanceM(from, courier) <= CourierTrip.LEFT_AFTER_M) return }
        planning = viewModelScope.launch {
            val router = streets()
            val planned = withContext(routing) { CourierTrip.plan(router, courier, stop) }
            if (_uiState.value.order?.let(::nextStopOf) != stop) return@launch
            // No way by street: no line and no minutes, never a straight line through houses.
            noRoute = if (planned == null) courier to stop else null
            _uiState.update {
                it.copy(trip = planned, minutesLeft = planned?.let { t -> CourierTrip.minutes(t.remainingM(courier), speedKmh) })
            }
        }
    }

    private suspend fun loadShops() {
        api.shops().onSuccess { shops -> _uiState.update { it.copy(shops = shops) } }
    }

    /**
     * For the offer or the order on screen: where to buy (asked once per order and step, the door is known only
     * after accepting) and the customer's photo (once per order).
     */
    private fun loadExtras() {
        val state = _uiState.value
        val offer = state.offer
        val order = state.order
        val orderId = offer?.orderId ?: order?.id
        if (orderId == null) {
            suggestedFor = null
            if (state.suggestions != null || state.suggesting) _uiState.update { it.copy(suggestions = null, suggesting = false) }
            return
        }
        val key = "$orderId:${if (offer != null) "offer" else "order"}"
        if (key != suggestedFor) {
            suggestedFor = key
            _uiState.update {
                it.copy(suggestions = it.suggestions?.takeIf { s -> s.orderId == orderId }, suggesting = it.suggestions?.orderId != orderId)
            }
            viewModelScope.launch {
                val result = api.suggestShops(orderId)
                // Still the same request on screen.
                val current = suggestedFor == key
                result.onSuccess { found ->
                    if (current) _uiState.update { it.copy(suggestions = found, suggesting = false) }
                }
                result.onFailure { error ->
                    if (current) {
                        _uiState.update { it.copy(suggesting = false) }
                        // Offline: try again on the next refresh. Anything else (an older server, a refusal) would only fail again.
                        if (isNetwork(error)) suggestedFor = null
                    }
                }
            }
        }
        val url = offer?.customerPhotoUrl ?: order?.customerPhotoUrl
        if (url != null && orderId !in state.faces && faceTried.add(orderId)) {
            viewModelScope.launch {
                api.downloadImage(url).onSuccess { bytes ->
                    _uiState.update { it.copy(faces = (it.faces + (orderId to bytes)).entries.toList().takeLast(4).associate { e -> e.key to e.value }) }
                }
            }
        }
    }

    private fun fineDueOf(order: CourierOrder?): FineDue? {
        val fine = order?.fine?.takeIf { it.isDue } ?: return null
        if (order.id in finesLater) return null
        return FineDue(order.id, fine.amountPiastres)
    }

    private fun isNetwork(error: Throwable?) = error is ApiError.Offline || error is ApiError.Timeout

    private fun isInactive(error: Throwable?) = error is ApiError.GuardFailed && error.reason.contains("courier_inactive")

    private fun noticeOf(error: Throwable?) = if (isNetwork(error)) CourierNotice.OFFLINE else CourierNotice.FAILED

    companion object {
        const val POLL_MS = 20_000L
        const val TICK_MS = 250L
        const val NOTICE_MS = 5_000L
        const val DELIVERED_MS = 6_000L
        const val COURIER_SPEED_KMH = 18.0
        private const val JPEG = "image/jpeg"
    }
}
