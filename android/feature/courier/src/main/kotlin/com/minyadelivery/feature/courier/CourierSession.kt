package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.CourierLive
import com.minyadelivery.core.domain.CourierLiveEvent
import com.minyadelivery.core.domain.LocationFix
import com.minyadelivery.core.domain.SendIntervals
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * One shift's live side, shared by the location service and the screens: the courier's socket, where the
 * phone is, and how often the hub wants positions. Lives as long as the app; runs only while on shift.
 */
class CourierSession(private val live: CourierLive, private val scope: CoroutineScope) {
    private val _position = MutableStateFlow<LocationFix?>(null)
    val position: StateFlow<LocationFix?> = _position.asStateFlow()

    private val _intervals = MutableStateFlow(SendIntervals())
    val intervals: StateFlow<SendIntervals> = _intervals.asStateFlow()

    private val _connected = MutableStateFlow(false)
    val connected: StateFlow<Boolean> = _connected.asStateFlow()

    private val _orderChanges = MutableSharedFlow<String>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    /** Order ids the hub says changed; the screen reads them again over HTTPS. */
    val orderChanges: SharedFlow<String> = _orderChanges.asSharedFlow()

    private val _busy = MutableStateFlow(false)
    /** Carrying an order: positions go out more often (`busy`). */
    val busyState: StateFlow<Boolean> = _busy.asStateFlow()
    var busy: Boolean
        get() = _busy.value
        set(value) {
            _busy.value = value
        }

    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            live.connect { busy }.collect { event ->
                when (event) {
                    is CourierLiveEvent.Config -> _intervals.value = event.intervals
                    is CourierLiveEvent.OrderChanged -> _orderChanges.tryEmit(event.orderId)
                    is CourierLiveEvent.Connection -> _connected.value = event.up
                }
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        _connected.value = false
    }

    /** A new position from the phone: shown at once, sent when the socket can. */
    fun onFix(fix: LocationFix) {
        _position.value = fix
        if (job?.isActive == true) live.send(fix)
    }
}
