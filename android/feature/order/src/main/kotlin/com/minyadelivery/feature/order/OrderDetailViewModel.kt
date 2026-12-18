package com.minyadelivery.feature.order

import com.minyadelivery.core.domain.OrderRating
import com.minyadelivery.core.domain.RatingTag
import com.minyadelivery.core.domain.OrderState
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderAction
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDetail
import com.minyadelivery.core.domain.leavesOutcomeUnknown
import java.util.UUID
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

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
    /** The «مش موافق» confirm on the price is open. */
    val showRejectPriceDialog: Boolean = false,
    val error: Throwable? = null,
    val infoNotice: OrderNotice? = null,
    /** After delivery: the customer's rating once known (null while unknown or not rated). */
    val rating: OrderRating? = null,
    /** True once we know whether this delivered order was rated. */
    val ratingKnown: Boolean = false,
    val ratingStars: Int = 0,
    val ratingTags: Set<RatingTag> = emptySet(),
    val isSendingRating: Boolean = false,
    val ratingFailed: Boolean = false,
)

class OrderDetailViewModel(
    private val orderId: String,
    private val orderApi: OrderApi,
    private val pollIntervalMs: Long = POLL_INTERVAL_MS,
    initialNotice: OrderNotice? = null,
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

    fun setVisible(visible: Boolean) {
        if (visible == isVisible) return
        isVisible = visible
        if (visible) {
            startPollingLoop()
        } else {
            pollingJob?.cancel()
            pollingJob = null
        }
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

    /** «مش موافق»: asks first, because refusing ends the order (and may make a fine). */
    fun onRequestRejectPrice() {
        val current = _uiState.value.order ?: return
        if (OrderAction.REJECT_PRICE !in current.allowedActions) return
        _uiState.update { it.copy(showRejectPriceDialog = true) }
    }

    fun onDismissRejectPrice() {
        _uiState.update { it.copy(showRejectPriceDialog = false) }
    }

    fun onConfirmRejectPrice() {
        val current = _uiState.value.order ?: return
        if (_uiState.value.isSubmittingCommand) return
        if (OrderAction.REJECT_PRICE !in current.allowedActions) return
        _uiState.update { it.copy(showRejectPriceDialog = false) }
        executeCommand(action = OrderAction.REJECT_PRICE, expectedVersion = current.version)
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

    fun onRatingStars(stars: Int) = _uiState.update { it.copy(ratingStars = stars.coerceIn(1, 5), ratingFailed = false) }

    fun onRatingTag(tag: RatingTag) = _uiState.update {
        it.copy(ratingTags = if (tag in it.ratingTags) it.ratingTags - tag else it.ratingTags + tag)
    }

    fun onSendRating() {
        val state = _uiState.value
        if (state.isSendingRating || state.ratingStars == 0 || state.rating != null) return
        val rating = OrderRating(state.ratingStars, state.ratingTags)
        _uiState.update { it.copy(isSendingRating = true, ratingFailed = false) }
        viewModelScope.launch {
            val result = orderApi.rateOrder(orderId, rating)
            val alreadyRated = (result.exceptionOrNull() as? ApiError.GuardFailed)?.reason?.contains("already_rated") == true
            _uiState.update {
                if (result.isSuccess || alreadyRated) {
                    it.copy(isSendingRating = false, rating = rating, ratingKnown = true)
                } else {
                    it.copy(isSendingRating = false, ratingFailed = true)
                }
            }
        }
    }

    private suspend fun loadRatingOnce(detail: OrderDetail) {
        if (detail.state != OrderState.DELIVERED || _uiState.value.ratingKnown) return
        orderApi.getRating(orderId).onSuccess { rating ->
            _uiState.update { it.copy(rating = rating, ratingKnown = true) }
        }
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
                    )
                }
                loadRatingOnce(detail)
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
    }
}
