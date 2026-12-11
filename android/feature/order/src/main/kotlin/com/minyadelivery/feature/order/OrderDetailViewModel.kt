package com.minyadelivery.feature.order

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.leavesOutcomeUnknown
import com.minyadelivery.core.domain.tracking.CourierFix
import com.minyadelivery.core.domain.tracking.CourierTracker
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import com.minyadelivery.core.domain.tracking.TrackingLink
import com.minyadelivery.core.domain.tracking.TrackingUpdate
import com.minyadelivery.core.domain.tracking.TripPlanner
import com.minyadelivery.core.domain.tracking.TripProgress
import com.minyadelivery.core.domain.tracking.showsCourier
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class OrderNotice {
    STATE_CHANGED,
    EDIT_KEPT_AS_DRAFT,
}

data class OrderDetailUiState(
    val order: OrderDetail? = null,
    val isLoading: Boolean = true,
    val isRefreshing: Boolean = false,
    val isSubmittingCommand: Boolean = false,
    val answerInput: String = "",
    val showCancelDialog: Boolean = false,
    val error: Throwable? = null,
    val infoNotice: OrderNotice? = null,
    /** Live courier, only while the server lets this customer see them. */
    val tracking: CourierTrackingUi? = null,
)

data class CourierTrackingUi(
    val link: TrackingLink = TrackingLink.CONNECTING,
    /** Recent positions, oldest first. */
    val fixes: List<CourierFix> = emptyList(),
    val fixesVersion: Int = 0,
    val fixesReceivedAtMs: Long = 0L,
    /** The courier sent nothing for a while; the map shows the last known place, greyed. */
    val lost: Boolean = false,
    val trip: CourierTrip? = null,
    val progress: TripProgress? = null,
) {
    val hasPosition: Boolean get() = fixes.isNotEmpty()
}

class OrderDetailViewModel(
    private val orderId: String,
    private val orderApi: OrderApi,
    private val pollIntervalMs: Long = POLL_INTERVAL_MS,
    initialNotice: OrderNotice? = null,
    private val courierTracker: CourierTracker? = null,
    private val streetRouterSource: StreetRouterSource? = null,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val computeDispatcher: CoroutineDispatcher = Dispatchers.Default,
) : ViewModel() {

    /** One press of a button. It keeps its key until the server has answered it. */
    private data class Intent(
        val action: OrderAction,
        val payload: Map<String, String>,
        val expectedVersion: Int,
        val idempotencyKey: String = UUID.randomUUID().toString(),
    )

    private var unansweredIntent: Intent? = null

    private val _uiState = MutableStateFlow(OrderDetailUiState(infoNotice = initialNotice))
    val uiState: StateFlow<OrderDetailUiState> = _uiState.asStateFlow()

    private var isVisible = false
    private var pollingJob: Job? = null
    private var trackingJob: Job? = null
    private var courierSpeedKmh: Double? = null

    /** The order version for which the server gave no live link; asked again only once the order changes. */
    private var noLinkAtVersion: Int? = null
    private var speedAsked = false

    fun setVisible(visible: Boolean) {
        if (visible == isVisible) return
        isVisible = visible
        if (visible) {
            startPollingLoop()
        } else {
            pollingJob?.cancel()
            pollingJob = null
        }
        syncTracking()
    }

    fun refreshNow() {
        viewModelScope.launch {
            fetchOrder(silent = _uiState.value.order != null)
        }
    }

    fun onAnswerInputChanged(text: String) {
        _uiState.update { it.copy(answerInput = text.take(MoneyFormatter.MAX_ANSWER_LENGTH)) }
    }

    fun onSubmitClarificationAnswer() {
        val current = _uiState.value.order ?: return
        val answer = _uiState.value.answerInput.trim()
        if (answer.isEmpty() || _uiState.value.isSubmittingCommand) return
        if (OrderAction.ANSWER_CLARIFICATION !in current.allowedActions) return

        executeCommand(
            action = OrderAction.ANSWER_CLARIFICATION,
            expectedVersion = current.version,
            payload = mapOf("answer" to answer),
            clearAnswerOnSuccess = true,
        )
    }

    fun onApprovePrice() {
        val current = _uiState.value.order ?: return
        if (_uiState.value.isSubmittingCommand) return
        if (OrderAction.APPROVE_PRICE !in current.allowedActions) return

        executeCommand(
            action = OrderAction.APPROVE_PRICE,
            expectedVersion = current.version,
        )
    }

    fun onRequestCancel() {
        val current = _uiState.value.order ?: return
        if (OrderAction.CANCEL !in current.allowedActions) return
        _uiState.update { it.copy(showCancelDialog = true) }
    }

    fun onDismissCancelDialog() {
        _uiState.update { it.copy(showCancelDialog = false) }
    }

    fun onConfirmCancel() {
        val current = _uiState.value.order ?: return
        if (_uiState.value.isSubmittingCommand) return
        if (OrderAction.CANCEL !in current.allowedActions) return
        _uiState.update { it.copy(showCancelDialog = false) }

        executeCommand(
            action = OrderAction.CANCEL,
            expectedVersion = current.version,
        )
    }

    fun onDismissInfoNotice() {
        _uiState.update { it.copy(infoNotice = null) }
    }

    private fun startPollingLoop() {
        pollingJob?.cancel()
        pollingJob = viewModelScope.launch {
            fetchOrder(silent = _uiState.value.order != null)
            while (isActive && isVisible) {
                val current = _uiState.value.order
                if (current != null && current.state.isTerminal) {
                    break
                }
                delay(pollIntervalMs)
                val latest = _uiState.value.order
                if (!isVisible || (latest != null && latest.state.isTerminal)) break
                fetchOrder(silent = true)
            }
        }
    }

    private suspend fun fetchOrder(silent: Boolean) {
        _uiState.update { state ->
            state.copy(
                isLoading = !silent && state.order == null,
                isRefreshing = silent,
            )
        }
        orderApi.getOrder(orderId).fold(
            onSuccess = { detail ->
                // The order moved on, so a later press means something new.
                if (detail.version != unansweredIntent?.expectedVersion) unansweredIntent = null
                _uiState.update { state ->
                    // Answers may overtake each other; an older one never replaces a newer order.
                    val newest = state.order?.takeIf { it.version > detail.version } ?: detail
                    state.copy(
                        order = newest,
                        isLoading = false,
                        isRefreshing = false,
                        error = null,
                        tracking = state.tracking.takeIf { newest.state.showsCourier },
                    )
                }
                syncTracking()
                if (_uiState.value.tracking != null) replanTrip()
            },
            onFailure = { err ->
                _uiState.update { state ->
                    state.copy(
                        isLoading = false,
                        isRefreshing = false,
                        error = err,
                    )
                }
            },
        )
    }

    /** Runs the live link exactly while the screen is visible and the server lets the customer see the courier. */
    private fun syncTracking() {
        val tracker = courierTracker ?: return
        val order = _uiState.value.order
        val wanted = isVisible && order != null && order.state.showsCourier && order.version != noLinkAtVersion
        if (wanted && trackingJob == null) {
            _uiState.update { it.copy(tracking = it.tracking ?: CourierTrackingUi()) }
            trackingJob = viewModelScope.launch {
                askCourierSpeedOnce()
                tracker.track(orderId).collect { onTrackingUpdate(it) }
            }
        } else if (!wanted && trackingJob != null) {
            trackingJob?.cancel()
            trackingJob = null
        }
    }

    private suspend fun askCourierSpeedOnce() {
        if (speedAsked) return
        speedAsked = true
        courierSpeedKmh = orderApi.getService().getOrNull()?.courierSpeedKmh?.takeIf { it > 0 }
    }

    private suspend fun onTrackingUpdate(update: TrackingUpdate) {
        when (update) {
            is TrackingUpdate.Link -> {
                _uiState.update { state -> state.copy(tracking = state.tracking?.copy(link = update.link)) }
                if (update.link == TrackingLink.UNAVAILABLE) {
                    // The order moved on (finished, or the courier changed): read it again.
                    noLinkAtVersion = _uiState.value.order?.version
                    trackingJob = null
                    fetchOrder(silent = true)
                }
            }
            is TrackingUpdate.Positions -> {
                _uiState.update { state ->
                    val t = state.tracking ?: return@update state
                    val newestKnown = t.fixes.lastOrNull()?.atMs ?: Long.MIN_VALUE
                    val added = update.fixes.filter { it.atMs > newestKnown }
                    if (added.isEmpty()) return@update state
                    val all = t.fixes + added
                    val keepFrom = all.last().atMs - KEEP_FIXES_MS
                    state.copy(
                        tracking = t.copy(
                            fixes = all.filter { it.atMs >= keepFrom }.takeLast(MAX_FIXES),
                            fixesVersion = t.fixesVersion + 1,
                            fixesReceivedAtMs = update.receivedAtMs,
                            lost = false,
                        ),
                    )
                }
                replanTrip()
            }
            is TrackingUpdate.Lost -> {
                _uiState.update { state -> state.copy(tracking = state.tracking?.copy(lost = true)) }
            }
            is TrackingUpdate.OrderChanged -> {
                val known = _uiState.value.order?.version ?: Int.MIN_VALUE
                if (update.version > known) fetchOrder(silent = true)
            }
        }
    }

    /** Plans the street trip to the next stop again when there is none, the stop changed or the courier left it. */
    private suspend fun replanTrip() {
        val state = _uiState.value
        val order = state.order ?: return
        val tracking = state.tracking ?: return
        val courier = tracking.fixes.lastOrNull()?.point ?: return
        val stop = TripPlanner.nextStop(order.state, order.purchasePoint, order.addressPoint)
        if (stop == null) {
            _uiState.update { it.copy(tracking = it.tracking?.copy(trip = null, progress = null)) }
            return
        }
        val current = tracking.trip?.takeIf { it.stop == stop }
        val progressOnCurrent = current?.let { TripPlanner.progress(it, courier, courierSpeedKmh) }
        val trip: CourierTrip?
        val progress: TripProgress?
        if (current != null && progressOnCurrent != null) {
            trip = current
            progress = progressOnCurrent
        } else {
            val router = streetRouterSource?.router()
            trip = router?.let { withContext(computeDispatcher) { TripPlanner.plan(it, courier, stop) } }
            progress = trip?.let { TripPlanner.progress(it, courier, courierSpeedKmh) }
        }
        _uiState.update { s ->
            // A newer order state may have arrived meanwhile; keep only what still fits it.
            val o = s.order
            if (o == null || TripPlanner.nextStop(o.state, o.purchasePoint, o.addressPoint) != stop) return@update s
            s.copy(tracking = s.tracking?.copy(trip = trip, progress = progress))
        }
    }

    private fun executeCommand(
        action: OrderAction,
        expectedVersion: Int,
        payload: Map<String, String> = emptyMap(),
        clearAnswerOnSuccess: Boolean = false,
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSubmittingCommand = true, error = null, infoNotice = null) }
            val intent = unansweredIntent?.takeIf { it.action == action && it.payload == payload }
                ?: Intent(action, payload, expectedVersion)
            unansweredIntent = intent
            val result = orderApi.sendCommand(
                orderId = orderId,
                idempotencyKey = intent.idempotencyKey,
                action = intent.action,
                expectedVersion = intent.expectedVersion,
                payload = intent.payload,
            )
            if (result.exceptionOrNull()?.leavesOutcomeUnknown != true) unansweredIntent = null

            result.fold(
                onSuccess = {
                    if (clearAnswerOnSuccess) {
                        _uiState.update { it.copy(answerInput = "") }
                    }
                    // Refresh immediately after each command to load updated allowed_actions & details
                    fetchOrder(silent = true)
                    _uiState.update { it.copy(isSubmittingCommand = false) }
                },
                onFailure = { err ->
                    if (err is ApiError.VersionConflict) {
                        // Reload and show the new state, NEVER an error wall!
                        fetchOrder(silent = true)
                        _uiState.update { state ->
                            state.copy(
                                isSubmittingCommand = false,
                                error = null,
                                infoNotice = OrderNotice.STATE_CHANGED,
                            )
                        }
                    } else {
                        _uiState.update { state ->
                            state.copy(
                                isSubmittingCommand = false,
                                error = err,
                            )
                        }
                    }
                },
            )
        }
    }

    companion object {
        const val POLL_INTERVAL_MS = 20_000L
        private const val KEEP_FIXES_MS = 90_000L
        private const val MAX_FIXES = 60
    }
}
