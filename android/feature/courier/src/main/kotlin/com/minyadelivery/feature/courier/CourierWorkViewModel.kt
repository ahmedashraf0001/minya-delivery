package com.minyadelivery.feature.courier

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierApi
import com.minyadelivery.core.domain.CourierOffer
import com.minyadelivery.core.domain.CourierOrder
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.ShopCategory
import com.minyadelivery.core.domain.ShopPlace
import com.minyadelivery.core.domain.ShopSuggestions
import com.minyadelivery.core.domain.offerSecondsLeft
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.domain.tracking.CourierSample
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.Eta
import com.minyadelivery.core.domain.tracking.EtaEstimator
import com.minyadelivery.core.domain.tracking.StopGeofence
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.distanceM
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
    /** A command could not reach the server; it goes out by itself, in order, when the net is back. */
    val queued: Boolean = false,
    /** Commands not yet sent: held for the undo, or waiting for the net. */
    val pendingSteps: Int = 0,
    /** The last call to the server failed for want of a network. */
    val offline: Boolean = false,
    /** The step just confirmed that can still be taken back. */
    val undo: UndoState? = null,
    /** The server refused a command the courier gave while offline (or one that others were built on). */
    val refusals: List<CourierAction> = emptyList(),
    val notice: CourierNotice? = null,
    val delivered: Delivered? = null,
    val receiptPath: String? = null,
    /** A photo of the goods, for a purchase without a receipt. */
    val goodsPath: String? = null,
    /** The shop has no receipt: a photo of the goods stands in for it. */
    val noReceipt: Boolean = false,
    /** A photo of the price tag, sent with the price. */
    val pricePhotoPath: String? = null,
    val uploadingReceipt: Boolean = false,
    val trip: CourierTrip? = null,
    /** When the courier gets to the next stop, from the way left and the recent real speed. */
    val eta: Eta? = null,
    /** The way left to the next stop, metres. */
    val remainingM: Int? = null,
    /** How far beyond the arrival lock the shop is (rounded to 50 m); null when near, or when the position is unknown. */
    val lockedBy: Int? = null,
    /** A precise fix has stayed near the next stop long enough: the card rises and offers the swipe. */
    val nearStop: Boolean = false,
    /** Seconds the customer has not answered the price; null when nobody waits for one. */
    val priceWaitSeconds: Int? = null,
    /** Seconds the courier has waited for an absent customer; null when not waiting. */
    val absentSeconds: Int? = null,
    /** The customer agreed to this amount in the app: shown until the courier presses «تمام». */
    val answerBanner: Long? = null,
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
    /** The customer owes a fine on the order that just ended; null once collected or put off. */
    val fineDue: FineDue? = null,
    val collectingFine: Boolean = false,
)

/** The step that was just confirmed and for how many more seconds it can be taken back. */
data class UndoState(val action: CourierAction, val secondsLeft: Int)

/** Where the customer gave their answer on the price when the courier records it for them. */
enum class AnswerChannel(val wire: String) { PHONE("phone"), WHATSAPP("whatsapp") }

/** A fine the customer owes on an order that ended; the courier collects it. */
data class FineDue(val orderId: String, val amountPiastres: Long)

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
    /** How long a confirmed step is held before it is sent, so the courier can take it back. */
    private val undoMs: Long = UNDO_MS,
) : ViewModel() {

    val motion = CourierMotion()

    private val _uiState = MutableStateFlow(CourierWorkUiState())
    val uiState: StateFlow<CourierWorkUiState> = _uiState.asStateFlow()

    private val queue = CommandQueue()
    private var serverOffer: CourierOffer? = null
    private var serverOrder: CourierOrder? = null
    private val eta = EtaEstimator()
    private val geofence = StopGeofence()
    private var geofenceFor: String? = null
    private var priceWaitSince: Long? = null
    private var priceWaitFor: Pair<String, Long>? = null
    private var absentSince: Long? = null
    private var ownApproval = false

    /** The shop the courier picked for this order, to teach the shop list after the purchase. */
    private var purchaseShop: ShopPlace? = null
    private var skewMs = 0L
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private var working: Job? = null
    private var planning: Job? = null
    private var noRoute: Pair<GeoPoint, GeoPoint>? = null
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
                eta.addSpeed(fix.speedMs)
                _uiState.update { it.copy(revision = it.revision + 1) }
                replanIfNeeded(fix.point)
                watchStop(fix)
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
                queue.clear()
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

    /** The main button for a step that needs nothing typed (held for the undo). */
    fun go(action: CourierAction) {
        val order = _uiState.value.order ?: return
        enqueue(action, order, positionPayload(), undoMs)
    }

    /**
     * «وصلت المحل» from far away: the courier says why ([farReason]) and the office hears of it with the position.
     * The press is never blocked, because the map can be wrong.
     */
    fun arriveAtSource(farReason: String?) {
        val order = _uiState.value.order ?: return
        val payload = positionPayload() + if (farReason != null) mapOf("far_reason" to farReason) else emptyMap()
        enqueue(CourierAction.ARRIVE_AT_SOURCE, order, payload, undoMs)
    }

    /** Something is wrong at this step; the office sees it and the order stays where it is. */
    fun reportProblem(kind: String, note: String? = null, photoPath: String? = null) {
        val order = _uiState.value.order ?: return
        val payload = buildMap<String, Any> {
            put("kind", kind)
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("note", it) }
            photoPath?.let { put("photo_path", it) }
        }
        enqueue(CourierAction.REPORT_PROBLEM, order, payload, 0L, tag = kind)
    }

    /** The shop is closed or the goods are not there: the courier ends the order (the screen asks first). */
    fun closeUnavailable(reason: String, note: String? = null) {
        val order = _uiState.value.order ?: return
        val payload = buildMap<String, Any> {
            put("reason", reason)
            note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("note", it) }
        }
        enqueue(CourierAction.CLOSE_UNAVAILABLE, order, payload, 0L)
    }

    /** The customer is somewhere else: the drop pin moves and the way is worked out again at once. */
    fun moveDrop(point: GeoPoint) {
        val order = _uiState.value.order ?: return
        enqueue(CourierAction.MOVE_DROP, order, mapOf("lat" to point.lat, "lng" to point.lng), 0L) { it.copy(addressPoint = point) }
    }

    /** Buying from another listed shop: the way to it is drawn at once. Allowed until the purchase. */
    fun setPurchaseShop(shop: ShopPlace) {
        val order = _uiState.value.order ?: return
        purchaseShop = shop
        enqueue(CourierAction.SET_PURCHASE_SHOP, order, mapOf("shop_id" to shop.id), 0L, tag = shop.id) {
            it.copy(purchasePoint = shop.point, purchasePlaceText = shop.name)
        }
    }

    /** Five minutes without an answer on the price: the courier gives the order up (the server checks the time). */
    fun customerDidNotAnswer() {
        val order = _uiState.value.order ?: return
        enqueue(CourierAction.REJECT_PRICE, order, mapOf("by" to "no_answer"), 0L)
    }

    /** The customer's price answer came in the app and the courier saw it. */
    fun ackAnswer() = _uiState.update { it.copy(answerBanner = null) }

    /** The courier starts waiting for an absent customer. */
    fun startAbsentWait() {
        if (absentSince == null) absentSince = nowMs()
        publishTimers()
    }

    fun stopAbsentWait() {
        absentSince = null
        publishTimers()
    }

    /** Takes back the step just confirmed, if its hold is not over. */
    fun undo() {
        val taken = queue.undo(nowMs())
        if (taken.isEmpty()) return
        if (taken.any { it.action == CourierAction.MARK_DELIVERED }) _uiState.update { it.copy(delivered = null) }
        publish()
    }

    fun enterPrice(piastres: Long) {
        val order = _uiState.value.order ?: return
        if (piastres <= 0) return
        val photo = _uiState.value.pricePhotoPath
        // Offline the courier already sees the wait for the customer; a corrected price replaces one still waiting.
        val waiting = { o: CourierOrder ->
            o.copy(
                state = OrderState.PRICE_PENDING, quotedPricePiastres = piastres, approvedPricePiastres = null,
                allowedActions = listOf(CourierAction.ENTER_PRICE),
            )
        }
        val payload = mapOf<String, Any>("quoted_price_piastres" to piastres) + if (photo != null) mapOf("price_attachment_path" to photo) else emptyMap()
        enqueue(CourierAction.ENTER_PRICE, order, payload, 0L, projection = waiting, replace = true)
    }

    /** A resized JPEG of the receipt; it is uploaded at once and sent with the purchase. */
    fun attachReceipt(jpeg: ByteArray) = attachPhoto(jpeg) { path -> copy(receiptPath = path ?: receiptPath) }

    /** A resized JPEG of the price tag; it goes with the price. */
    fun attachPrice(jpeg: ByteArray) = attachPhoto(jpeg) { path -> copy(pricePhotoPath = path ?: pricePhotoPath) }

    /** The shop gave no receipt: the goods' photo is asked for instead (the server flags it with the purchase). */
    fun noReceipt() = _uiState.update { it.copy(noReceipt = true) }

    /** The courier saw why a step they gave offline was refused. */
    fun dismissRefusal() = _uiState.update { it.copy(refusals = emptyList()) }

    /** A resized JPEG of the goods, for a purchase with no receipt. */
    fun attachGoods(jpeg: ByteArray) = attachPhoto(jpeg) { path -> copy(goodsPath = path ?: goodsPath) }

    private fun attachPhoto(jpeg: ByteArray, store: CourierWorkUiState.(String?) -> CourierWorkUiState) {
        val order = _uiState.value.order ?: return
        _uiState.update { it.copy(uploadingReceipt = true, notice = null) }
        viewModelScope.launch {
            val path = api.createUploadSlot(order.id, JPEG, jpeg.size.toLong())
                .mapCatching { slot -> api.uploadPhotoBytes(slot.uploadUrl, JPEG, jpeg).getOrThrow(); slot.path }
            _uiState.update {
                it.store(path.getOrNull()).copy(
                    uploadingReceipt = false,
                    notice = if (path.isFailure) CourierNotice.PHOTO_FAILED else null,
                )
            }
        }
    }

    /** The purchase: with the receipt's photo, or with the goods' photo when there is no receipt. Then the way to the customer starts. */
    fun purchase() {
        val state = _uiState.value
        val order = state.order ?: return
        if (order.waitsForPriceApproval) {
            _uiState.update { it.copy(notice = CourierNotice.PRICE_NOT_APPROVED) }
            return
        }
        val payload = when {
            !state.noReceipt && state.receiptPath != null -> mapOf("receipt_attachment_path" to state.receiptPath)
            state.noReceipt && state.goodsPath != null -> mapOf("goods_photo_path" to state.goodsPath)
            else -> {
                _uiState.update { it.copy(notice = CourierNotice.RECEIPT_REQUIRED) }
                return
            }
        }
        val group = Any()
        val readyAt = nowMs() + undoMs
        if (enqueue(CourierAction.MARK_PURCHASED, order, payload, undoMs, group = group, readyAt = readyAt)) {
            // The map turns to the customer by itself: the way starts in the same hold, and an undo takes both back.
            queue.add(command(CourierAction.START_DELIVERY, order, emptyMap(), readyAt, "", group = group))
            publish()
        }
    }

    fun deliver() {
        val order = _uiState.value.order ?: return
        val collected = order.amountDuePiastres ?: return
        if (!enqueue(CourierAction.MARK_DELIVERED, order, positionPayload() + mapOf("collected_piastres" to collected), undoMs)) return
        _uiState.update { it.copy(delivered = Delivered(collected, ++deliveredCount)) }
    }

    /** The customer agreed to the price outside the app ([via]: on the phone or on WhatsApp); the courier records it. */
    fun customerApproved(via: AnswerChannel) = priceAnswer(CourierAction.APPROVE_PRICE, via)

    /** The customer refused the price on the phone; the order ends (the screen asks first). */
    fun customerRefusedByPhone() = priceAnswer(CourierAction.REJECT_PRICE, AnswerChannel.PHONE)

    private fun priceAnswer(action: CourierAction, via: AnswerChannel) {
        val order = _uiState.value.order ?: return
        if (action !in order.allowedActions) return
        ownApproval = action == CourierAction.APPROVE_PRICE
        enqueue(action, order, mapOf("by" to via.wire), 0L)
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
        val hold = if (action == CourierAction.ACCEPT_OFFER) undoMs else 0L
        val readyAt = nowMs() + hold
        if (queue.add(QueuedCommand(action, offer.orderId, offer.version, emptyMap(), readyAt, tag = ""))) {
            publish()
            launchSend(hold)
        }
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
                drain()
                refresh()
                // The socket wakes us on news; without it the server is asked every 20 s.
                withTimeoutOrNull(if (session.connected.value) pollMs * 3 else pollMs) { wake.receive() }
            }
        }
    }

    private suspend fun refresh() {
        val current = api.current().getOrElse { error ->
            if (isNetwork(error)) _uiState.update { it.copy(notice = CourierNotice.OFFLINE, offline = true) }
            return
        }
        skewMs = current.serverSkewMs
        val before = _uiState.value
        // An order that ended stays only for its fine; it is not work any more.
        val newServerOrder = current.order?.takeIf { !it.state.isTerminal }
        serverOffer = current.offer
        serverOrder = newServerOrder
        val newOrder = newServerOrder?.let(queue::shown)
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
        trackPriceWait(newOrder)
        val previous = before.order
        val answered = previous != null && previous.waitsForPriceApproval && newOrder != null && newOrder.id == previous.id &&
            newOrder.state == OrderState.PRICE_PENDING && !newOrder.waitsForPriceApproval
        val banner = if (answered && !ownApproval) newOrder?.approvedPricePiastres else null
        if (answered) ownApproval = false
        val sameStep = newOrder?.id == previous?.id && newOrder?.state == previous?.state
        _uiState.update {
            it.copy(
                offline = false,
                offer = visibleOffer(),
                order = newOrder,
                delivered = if (current.offer != null || newOrder != null) null else it.delivered,
                secondsLeft = current.offer?.let { offer -> offerSecondsLeft(offer.expiresAtMs, nowMs(), skewMs) } ?: 0,
                notice = if (it.notice == CourierNotice.OFFLINE || somethingNew) null else it.notice,
                // A receipt or a goods photo belongs to one order's purchase only.
                receiptPath = if (sameStep) it.receiptPath else null,
                goodsPath = if (sameStep) it.goodsPath else null,
                noReceipt = sameStep && it.noReceipt,
                pricePhotoPath = if (sameStep) it.pricePhotoPath else null,
                answerBanner = if (newOrder?.id != previous?.id) null else banner ?: it.answerBanner,
                fineDue = if (it.collectingFine) it.fineDue else fineDue,
                pendingSteps = queue.size,
                queued = queue.all.any { c -> c.offline },
            )
        }
        if (newOrder?.id != previous?.id) {
            absentSince = null
            purchaseShop = null
        }
        loadExtras()
        autoStartDelivery()
        if (newOrder?.id != previous?.id || newOrder?.state != previous?.state) {
            noRoute = null
            geofence.reset()
            // Speed from one leg or order says nothing about the next.
            eta.reset()
            _uiState.update { it.copy(trip = null, eta = null, remainingM = null, nearStop = false) }
            session.position.value?.let { fix ->
                replanIfNeeded(fix.point)
                watchStop(fix)
            }
        }
        publishTimers()
    }

    /** The offer on screen: the server's, unless the courier already answered it (held for the undo). */
    private fun visibleOffer(): CourierOffer? =
        serverOffer?.takeIf { offer -> queue.all.none { it.orderId == offer.orderId && it.action in OFFER_ANSWERS } }

    /** Shows the server's order with every command still waiting applied (what the courier did, even offline). */
    private fun publish() {
        val server = serverOrder
        val shown = server?.let(queue::shown)
        val before = _uiState.value.order
        _uiState.update {
            it.copy(
                offer = visibleOffer(),
                order = if (server == null) it.order else shown,
                pendingSteps = queue.size,
                queued = queue.all.any { c -> c.offline },
                undo = undoOf(),
            )
        }
        if (shown != null && (shown.state != before?.state || shown.purchasePoint != before.purchasePoint || shown.addressPoint != before.addressPoint)) {
            noRoute = null
            geofence.reset()
            eta.reset()
            _uiState.update { it.copy(trip = null, eta = null, remainingM = null, nearStop = false) }
            session.position.value?.point?.let(::replanIfNeeded)
        }
    }

    private fun undoOf(): UndoState? = queue.held(nowMs())?.let { held ->
        UndoState(held.action, ((held.readyAtMs - nowMs() + 999) / 1000).toInt().coerceAtLeast(1))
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
            _uiState.update { it.copy(undo = undoOf()) }
            publishTimers()
            delay(TICK_MS)
        }
    }

    /** Starts counting how long the customer has taken to answer a price, per price. */
    private fun trackPriceWait(order: CourierOrder?) {
        val waiting = order?.takeIf { it.waitsForPriceApproval }
        val mark = waiting?.let { it.id to (it.quotedPricePiastres ?: 0L) }
        if (mark != priceWaitFor) {
            priceWaitFor = mark
            priceWaitSince = if (mark != null) nowMs() else null
        }
    }

    private fun publishTimers() {
        val now = nowMs()
        val price = priceWaitSince?.let { ((now - it) / 1000).toInt() }
        val absent = absentSince?.let { ((now - it) / 1000).toInt() }
        _uiState.update { if (it.priceWaitSeconds == price && it.absentSeconds == absent) it else it.copy(priceWaitSeconds = price, absentSeconds = absent) }
    }

    private fun positionPayload(): Map<String, Any> =
        session.position.value?.point?.let { mapOf<String, Any>("lat" to it.lat, "lng" to it.lng) }.orEmpty()

    private fun command(
        action: CourierAction,
        order: CourierOrder,
        payload: Map<String, Any>,
        readyAt: Long,
        tag: String,
        projection: ((CourierOrder) -> CourierOrder)? = null,
        group: Any = Any(),
    ) = QueuedCommand(
        action = action,
        orderId = order.id,
        version = serverOrder?.takeIf { it.id == order.id }?.version ?: order.version,
        payload = payload,
        readyAtMs = readyAt,
        tag = tag,
        group = group,
        projection = { projection?.invoke(it) ?: afterAction(it, action) },
    )

    /** Puts the courier's command in the line (held [holdMs] for the undo). False for a double tap. */
    private fun enqueue(
        action: CourierAction,
        order: CourierOrder,
        payload: Map<String, Any>,
        holdMs: Long,
        tag: String = "",
        group: Any = Any(),
        readyAt: Long = nowMs() + holdMs,
        replace: Boolean = false,
        projection: ((CourierOrder) -> CourierOrder)? = null,
    ): Boolean {
        val made = command(action, order, payload, readyAt, tag, projection, group)
        if (replace) queue.addOrReplace(made) else if (!queue.add(made)) return false
        publish()
        launchSend(holdMs)
        return true
    }

    private fun launchSend(holdMs: Long) {
        viewModelScope.launch {
            if (holdMs > 0) delay(holdMs)
            drain()
        }
    }

    /** Sends what is ready, one command at a time, oldest first; stops at the first one the net lets through no more. */
    private suspend fun drain() {
        var sentAny = false
        while (true) {
            if (_uiState.value.sending != null) return
            val next = queue.next(nowMs()) ?: break
            _uiState.update { it.copy(sending = next.action, notice = null) }
            val result = api.sendCommand(next.orderId, next.key, next.action, next.version, next.payload)
            val error = result.exceptionOrNull()
            when {
                error == null -> {
                    queue.done(next, result.getOrThrow().version)
                    sentAny = true
                    if (next.action == CourierAction.MARK_PURCHASED) learnShop(next.orderId)
                    _uiState.update { it.copy(sending = null, offline = false) }
                    publish()
                }
                isNetwork(error) -> {
                    // Same key next time: the server does it once even if this press did reach it.
                    next.offline = true
                    _uiState.update { it.copy(sending = null, offline = true) }
                    publish()
                    return
                }
                else -> {
                    val dropped = queue.refused(next)
                    val notice = when {
                        error is ApiError.VersionConflict -> CourierNotice.CHANGED_ON_SERVER
                        error is ApiError.GuardFailed && error.reason.contains("price_not_approved") -> CourierNotice.PRICE_NOT_APPROVED
                        next.action == CourierAction.ACCEPT_OFFER -> CourierNotice.OFFER_TAKEN
                        else -> CourierNotice.FAILED
                    }
                    // A step given offline, or one others stood on, is explained: one card for each step lost.
                    val explain = if (next.offline || dropped.size > 1) dropped.map { it.action } else emptyList()
                    _uiState.update {
                        it.copy(sending = null, notice = notice, refusals = (it.refusals + explain).distinct(), delivered = null)
                    }
                    publish()
                    refresh()
                    return
                }
            }
        }
        if (sentAny) refresh()
    }

    /**
     * «اشتريت منين؟»: the purchase teaches the shop list. The shop is the one the courier picked, else the listed
     * shop right next to them. Never needed to go on: a failure is not shown.
     */
    private fun learnShop(orderId: String) {
        val here = session.position.value?.point
        val shop = boughtAtShop(purchaseShop, here, _uiState.value.shops) ?: return
        viewModelScope.launch { api.recordPurchaseShop(orderId, shop.id, null, here) }
    }

    /** A bought order always rides on: the way to the customer starts without another press. */
    private fun autoStartDelivery() {
        val order = _uiState.value.order ?: return
        if (order.state == OrderState.PURCHASED && CourierAction.START_DELIVERY in order.allowedActions) {
            enqueue(CourierAction.START_DELIVERY, order, emptyMap(), 0L)
        }
    }

    /** Fed by every position: whether the courier has stayed close enough to the next stop, and how far the shop's lock is. */
    private fun watchStop(fix: LocationFix) {
        val order = _uiState.value.order
        val stop = order?.let(::nextStopOf)
        val arrives = order?.state == OrderState.ACCEPTED || order?.state == OrderState.ON_THE_WAY
        if (order == null || stop == null || !arrives) {
            if (_uiState.value.nearStop || _uiState.value.lockedBy != null) _uiState.update { it.copy(nearStop = false, lockedBy = null) }
            return
        }
        val key = "${order.id}:${order.state}"
        if (geofenceFor != key) {
            geofenceFor = key
            geofence.reset()
        }
        val near = geofence.update(distanceM(fix.point, stop), fix.accuracyM, fix.atMs)
        val locked = if (order.state == OrderState.ACCEPTED) lockedDistance(fix.point, stop) else null
        _uiState.update { if (it.nearStop == near && it.lockedBy == locked) it else it.copy(nearStop = near, lockedBy = locked) }
    }

    private fun replanIfNeeded(courier: GeoPoint) {
        val order = _uiState.value.order ?: return
        val stop = nextStopOf(order) ?: return
        val trip = _uiState.value.trip
        if (trip != null && trip.stop == stop && !trip.isLeftBy(courier)) {
            publishEta(trip.remainingM(courier))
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
            _uiState.update { it.copy(trip = planned) }
            if (planned != null) publishEta(planned.remainingM(courier)) else _uiState.update { it.copy(eta = null, remainingM = null) }
        }
    }

    private fun publishEta(remainingM: Double) {
        _uiState.update { it.copy(eta = eta.estimate(remainingM, nowMs()), remainingM = remainingM.toInt()) }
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
        /** A confirmed step can be taken back for this long. */
        const val UNDO_MS = 5_000L
        private val OFFER_ANSWERS = setOf(CourierAction.ACCEPT_OFFER, CourierAction.DECLINE_OFFER)
        private const val JPEG = "image/jpeg"
    }
}
