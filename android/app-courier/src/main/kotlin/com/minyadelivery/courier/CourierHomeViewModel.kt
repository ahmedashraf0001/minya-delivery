package com.minyadelivery.courier

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.SessionState
import com.minyadelivery.core.domain.courier.CourierStep
import com.minyadelivery.core.domain.courier.CourierStepKind
import com.minyadelivery.core.domain.courier.CourierSteps
import com.minyadelivery.core.domain.tracking.CourierTrip
import com.minyadelivery.core.domain.tracking.StreetRouterSource
import com.minyadelivery.core.domain.tracking.TripPlanner
import com.minyadelivery.core.domain.tracking.TripProgress
import com.minyadelivery.core.domain.tracking.TripStop
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class CourierOffShiftUiState(
    val formattedPhone: String = "",
    val isSigningOut: Boolean = false,
)

/** What the courier fills in on the current step; cleared when the step changes. */
data class CourierStepInput(
    val priceText: String = "",
    val pricePhoto: CourierPhoto? = null,
    val receiptPhoto: CourierPhoto? = null,
    val photoUnreadable: Boolean = false,
)

data class CourierRoute(
    val trip: CourierTrip? = null,
    val progress: TripProgress? = null,
)

data class CourierHomeUiState(
    val account: CourierOffShiftUiState = CourierOffShiftUiState(),
    val work: CourierWorkState = CourierWorkState(),
    val step: CourierStep? = null,
    val input: CourierStepInput = CourierStepInput(),
    val route: CourierRoute = CourierRoute(),
    val locationAllowed: Boolean = true,
) {
    /** The price the courier typed, in piastres, or null when it is not a whole positive amount. */
    val typedPricePiastres: Long?
        get() = MoneyFormatter.parsePoundsToPiastres(input.priceText)?.takeIf { it > 0L }

    val priceOverBudget: Boolean
        get() {
            val typed = typedPricePiastres ?: return false
            val budget = work.order?.budgetPiastres ?: return false
            return typed > budget
        }
}

class CourierHomeViewModel(
    private val authRepository: AuthRepository,
    private val work: CourierWork,
    private val routerSource: StreetRouterSource? = null,
    private val computeDispatcher: CoroutineDispatcher = Dispatchers.Default,
    private val nowMs: () -> Long = System::currentTimeMillis,
) : ViewModel() {

    private val isSigningOut = MutableStateFlow(false)
    private val input = MutableStateFlow(CourierStepInput())
    private val route = MutableStateFlow(CourierRoute())
    private val locationAllowed = MutableStateFlow(true)
    private var stepKey: Any? = null
    private var planJob: Job? = null
    private var lastPlanAtMs = 0L

    private val account = combine(authRepository.sessionState, isSigningOut) { session, signingOut ->
        val phone = (session as? SessionState.SignedIn)?.session?.phone.orEmpty()
        CourierOffShiftUiState(
            formattedPhone = if (phone.isNotBlank()) PhoneRules.formatForDisplay(phone) else "",
            isSigningOut = signingOut,
        )
    }

    val uiState: StateFlow<CourierHomeUiState> = combine(
        account,
        work.state,
        input,
        route,
        locationAllowed,
    ) { acc, w, inp, r, loc ->
        CourierHomeUiState(
            account = acc,
            work = w,
            step = w.order?.let(CourierSteps::of),
            input = inp,
            route = r,
            locationAllowed = loc,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), CourierHomeUiState())

    init {
        work.refresh()
        viewModelScope.launch {
            work.state.map { s -> s.order?.let { it.id to CourierSteps.of(it).kind } }
                .distinctUntilChanged()
                .collect { key ->
                    if (key != stepKey) {
                        stepKey = key
                        input.value = CourierStepInput()
                    }
                }
        }
        viewModelScope.launch {
            work.state.collect { s ->
                val target = s.order?.let { CourierSteps.of(it).target }
                updateRoute(target, s)
            }
        }
    }

    fun onLocationPermission(granted: Boolean) {
        locationAllowed.value = granted
    }

    fun onRefresh() {
        work.clearProblem()
        work.refresh()
    }

    fun onDismissProblem() = work.clearProblem()

    fun onStartShift() {
        work.startShift()
    }

    fun onEndShift() {
        work.endShift()
    }

    fun onAcceptOffer() {
        work.acceptOffer()
    }

    fun onDeclineOffer() {
        work.declineOffer()
    }

    /** An offer whose countdown reached zero: the server decides what happens next. */
    fun onOfferExpired() {
        work.refresh()
    }

    fun onPriceChange(text: String) {
        val clean = MoneyFormatter.normalizeDigits(text).filter { it.isDigit() }.take(MAX_PRICE_DIGITS)
        input.value = input.value.copy(priceText = clean)
    }

    fun onPricePhoto(photo: CourierPhoto?) {
        input.value = input.value.copy(pricePhoto = photo ?: input.value.pricePhoto, photoUnreadable = photo == null)
    }

    fun onReceiptPhoto(photo: CourierPhoto?) {
        input.value = input.value.copy(receiptPhoto = photo ?: input.value.receiptPhoto, photoUnreadable = photo == null)
    }

    /** Reads the work and the input directly, never the derived UI state, which may lag a frame. */
    private fun snapshot(): CourierHomeUiState {
        val w = work.state.value
        return CourierHomeUiState(work = w, step = w.order?.let(CourierSteps::of), input = input.value)
    }

    fun onPrimary() {
        val state = snapshot()
        val step = state.step ?: return
        val action = step.primary
        when (step.kind) {
            CourierStepKind.ENTER_PRICE -> sendPrice(state)
            CourierStepKind.BUY_WITH_RECEIPT -> state.input.receiptPhoto?.let { work.markPurchased(it) }
            CourierStepKind.HAND_OVER -> if (action != null) work.markDelivered()
            CourierStepKind.WAIT_FOR_APPROVAL, CourierStepKind.WAITING -> Unit
            else -> if (action != null) work.stepAction(action)
        }
    }

    /** While the price waits for approval, the courier can send a corrected one. */
    fun onResendPrice() {
        val state = snapshot()
        if (state.step?.canReenterPrice == true) sendPrice(state)
    }

    private fun sendPrice(state: CourierHomeUiState) {
        val price = state.typedPricePiastres ?: return
        work.enterPrice(price, state.input.pricePhoto)
    }

    fun onSignOut() {
        if (isSigningOut.value) return
        isSigningOut.value = true
        viewModelScope.launch {
            authRepository.signOut()
            work.close()
            isSigningOut.value = false
        }
    }

    private fun updateRoute(target: TripStop?, s: CourierWorkState) {
        val source = routerSource
        val from = s.fixes.lastOrNull()?.point
        if (target == null || from == null || source == null) {
            if (route.value != CourierRoute()) route.value = CourierRoute()
            return
        }
        val current = route.value.trip
        if (current != null && current.stop == target) {
            val progress = TripPlanner.progress(current, from, null)
            if (progress != null) {
                route.value = CourierRoute(current, progress)
                return
            }
        }
        val now = nowMs()
        if (planJob?.isActive == true || (current?.stop == target && now - lastPlanAtMs < REPLAN_MIN_MS)) return
        lastPlanAtMs = now
        planJob = viewModelScope.launch {
            val trip = withContext(computeDispatcher) {
                source.router()?.let { TripPlanner.plan(it, from, target) }
            }
            route.value = CourierRoute(trip, trip?.let { TripPlanner.progress(it, from, null) })
        }
    }

    private companion object {
        const val MAX_PRICE_DIGITS = 6
        const val REPLAN_MIN_MS = 5_000L
    }
}

/** Sign-out only, for the off-shift screen when no shift can be run (sign-in tests). */
class CourierAccountViewModel(
    private val authRepository: AuthRepository,
) : ViewModel() {
    private val isSigningOut = MutableStateFlow(false)

    val uiState: StateFlow<CourierOffShiftUiState> = combine(authRepository.sessionState, isSigningOut) { session, signingOut ->
        val phone = (session as? SessionState.SignedIn)?.session?.phone.orEmpty()
        CourierOffShiftUiState(
            formattedPhone = if (phone.isNotBlank()) PhoneRules.formatForDisplay(phone) else "",
            isSigningOut = signingOut,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000L), CourierOffShiftUiState())

    fun onSignOut() {
        if (isSigningOut.value) return
        isSigningOut.value = true
        viewModelScope.launch {
            authRepository.signOut()
            isSigningOut.value = false
        }
    }
}
