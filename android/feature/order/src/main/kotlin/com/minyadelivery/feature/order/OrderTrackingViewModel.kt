package com.minyadelivery.feature.order

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.Clock
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.SystemClock
import com.minyadelivery.core.domain.tracking.CourierMotion
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.LiveEvent
import com.minyadelivery.core.domain.tracking.OrderLive
import com.minyadelivery.core.domain.tracking.StreetRouter
import com.minyadelivery.core.domain.tracking.distanceM
import com.minyadelivery.core.domain.tracking.hasCourierOnMap
import com.minyadelivery.core.domain.tracking.nextStopOf
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class OrderTrackingUiState(
    val trip: CourierTrip? = null,
    /** Estimated; null while there is nothing to estimate from. */
    val minutesLeft: Int? = null,
    /** Both ways together, 0 to 1. */
    val progress: Float = 0f,
    /** Minutes since the courier was last heard, only while their signal is lost. */
    val lostForMinutes: Int? = null,
    val courierSeen: Boolean = false,
    /** Changes with every news about the courier's position. */
    val revision: Int = 0,
)

/**
 * Follows the courier of one order while the screen is visible. Positions go into [motion], which the map
 * reads on every frame; the state holds only what the sheet says in words.
 */
class OrderTrackingViewModel(
    private val orderId: String,
    private val orderLive: OrderLive,
    private val courierSpeedKmh: suspend () -> Double?,
    private val streets: suspend () -> StreetRouter,
    /** A steady clock for movement; it does not jump when the phone's time is corrected. */
    val steadyClockMs: () -> Long,
    private val wallClock: Clock = SystemClock,
    private val routing: CoroutineDispatcher = Dispatchers.Default,
) : ViewModel() {

    val motion = CourierMotion()

    private val _uiState = MutableStateFlow(OrderTrackingUiState())
    val uiState: StateFlow<OrderTrackingUiState> = _uiState.asStateFlow()

    private val _orderChanges = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    /** The server says the order is newer than the one on the screen. */
    val orderChanges: SharedFlow<Unit> = _orderChanges.asSharedFlow()

    private var order: OrderDetail? = null
    private var noRoute: Pair<GeoPoint, GeoPoint>? = null
    private var speedKmh: Double? = null
    private var isVisible = false
    private var watching: Job? = null
    private var ticking: Job? = null
    private var planning: Job? = null

    fun onOrder(next: OrderDetail) {
        val before = order
        order = next
        if (before != null && nextStopOf(before) != nextStopOf(next)) {
            planning?.cancel()
            _uiState.update { it.copy(trip = null) }
        }
        watchOrStop()
        refresh()
    }

    fun setVisible(visible: Boolean) {
        isVisible = visible
        watchOrStop()
    }

    private fun watchOrStop() {
        val wanted = isVisible && order?.state?.hasCourierOnMap == true
        if (!wanted) {
            watching?.cancel()
            ticking?.cancel()
            watching = null
            ticking = null
            return
        }
        if (watching != null) return
        watching = viewModelScope.launch { orderLive.watch(orderId).collect(::onLive) }
        ticking = viewModelScope.launch {
            while (isActive) {
                refresh()
                delay(REFRESH_MS)
            }
        }
        if (motion.streets == null) viewModelScope.launch { motion.streets = streets() }
        if (speedKmh == null) {
            viewModelScope.launch {
                speedKmh = courierSpeedKmh() ?: return@launch
                refresh()
            }
        }
    }

    private fun onLive(event: LiveEvent) {
        when (event) {
            is LiveEvent.Positions -> motion.add(event.samples, steadyClockMs())
            LiveEvent.CourierLost -> motion.markLost()
            is LiveEvent.OrderChanged -> if (event.version > (order?.version ?: 0)) _orderChanges.tryEmit(Unit)
            is LiveEvent.Connection -> return
        }
        _uiState.update { it.copy(revision = it.revision + 1) }
        refresh()
    }

    /** Brings the words in line with where the courier is drawn now. */
    private fun refresh() {
        val current = order ?: return
        val pose = motion.pose(steadyClockMs())
        val trip = _uiState.value.trip
        if (pose != null) planIfNeeded(current, pose.point, trip)
        val speed = speedKmh
        val silentMs = wallClock.nowEpochMs() - (motion.lastSeenMs ?: 0L)
        _uiState.update { state ->
            state.copy(
                courierSeen = pose != null,
                lostForMinutes = if (pose?.lost == true) (silentMs / 60_000).toInt().coerceAtLeast(1) else null,
                minutesLeft = if (pose != null && !pose.lost && trip != null && speed != null) {
                    CourierTrip.minutes(trip.remainingM(pose.point), speed)
                } else {
                    null
                },
                progress = progressOf(current.state, if (pose != null) trip?.progress(pose.point) else null),
            )
        }
    }

    private fun planIfNeeded(current: OrderDetail, courier: GeoPoint, trip: CourierTrip?) {
        val stop = nextStopOf(current) ?: return
        if (planning?.isActive == true) return
        if (trip != null && trip.stop == stop && !trip.isLeftBy(courier)) return
        // No way was found from near here: try again only once the courier has moved on.
        noRoute?.let { (from, to) ->
            if (to == stop && distanceM(from, courier) <= CourierTrip.LEFT_AFTER_M) return
        }
        val covered = if (trip?.stop == stop) trip.coveredM(courier) else 0.0
        planning = viewModelScope.launch {
            val router = streets()
            val planned = withContext(routing) { CourierTrip.plan(router, courier, stop, covered) }
            if (order?.let(::nextStopOf) != stop) return@launch
            // No way by street: no line and no minutes, never a straight line through houses.
            _uiState.update { it.copy(trip = planned) }
            noRoute = if (planned == null) courier to stop else null
            planning = null
            if (planned != null) refresh()
        }
    }

    private fun progressOf(state: OrderState, wayShare: Double?): Float = when (state) {
        OrderState.ACCEPTED -> 0.05f + 0.35f * (wayShare ?: 0.0).toFloat()
        OrderState.AT_SOURCE, OrderState.PRICE_PENDING -> 0.45f
        OrderState.PURCHASED, OrderState.ON_THE_WAY -> 0.5f + 0.45f * (wayShare ?: 0.0).toFloat()
        OrderState.ARRIVED, OrderState.DELIVERED -> 1f
        else -> 0f
    }

    private companion object {
        const val REFRESH_MS = 2_000L
    }
}
