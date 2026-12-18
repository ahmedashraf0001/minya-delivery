package com.minyadelivery.feature.order

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.OrderSummary
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class CustomerOrderHomeUiState(
    val currentAddress: CustomerAddress? = null,
    val runningOrder: OrderSummary? = null,
    val lastFinishedOrder: OrderSummary? = null,
    val hasSavedDraft: Boolean = false,
    val isLoading: Boolean = true,
    val error: Throwable? = null,
    val isSigningOut: Boolean = false,
    /** What the customer still owes in cancel fines; null when nothing is due (or it could not be read). */
    val dueFinePiastres: Long? = null,
)

class CustomerOrderHomeViewModel(
    private val authRepository: AuthRepository,
    private val orderApi: OrderApi,
    private val draftStore: OrderDraftStore,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        CustomerOrderHomeUiState(hasSavedDraft = draftStore.load()?.requestText?.isNotBlank() == true),
    )
    val uiState: StateFlow<CustomerOrderHomeUiState> = _uiState.asStateFlow()

    init {
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            val hasDraft = draftStore.load()?.requestText?.isNotBlank() == true
            _uiState.update { it.copy(isLoading = true, error = null, hasSavedDraft = hasDraft) }

            val addrDeferred = async { orderApi.listAddresses() }
            val ordersDeferred = async { orderApi.listOrders() }
            val finesDeferred = async { orderApi.myFines() }
            val addrRes = addrDeferred.await()
            val ordersRes = ordersDeferred.await()
            // A notice only: a failed read never blocks the home screen.
            val dueFine = finesDeferred.await().getOrNull()?.sumOf { it.amountPiastres }?.takeIf { it > 0L }

            val err = addrRes.exceptionOrNull() ?: ordersRes.exceptionOrNull()
            val addresses = addrRes.getOrNull().orEmpty()
            val orders = ordersRes.getOrNull().orEmpty()

            val savedId = draftStore.loadSelectedAddressId()
            val chosenAddress = addresses.firstOrNull { it.id == savedId }
                ?: addresses.firstOrNull { it.isInsideServiceArea }
                ?: addresses.firstOrNull()
            if (chosenAddress != null && savedId == null && chosenAddress.isInsideServiceArea) {
                draftStore.saveSelectedAddressId(chosenAddress.id)
            }

            val running = orders.firstOrNull { it.state.isRunning }
            val lastFinished = orders.firstOrNull { it.state == OrderState.DELIVERED }
                ?: orders.firstOrNull { it.state.isTerminal }

            _uiState.update { state ->
                state.copy(
                    currentAddress = chosenAddress ?: state.currentAddress,
                    runningOrder = running,
                    lastFinishedOrder = lastFinished,
                    hasSavedDraft = draftStore.load()?.requestText?.isNotBlank() == true,
                    isLoading = false,
                    error = err,
                    dueFinePiastres = dueFine,
                )
            }
        }
    }

    fun onAddressSelected(address: CustomerAddress) {
        draftStore.saveSelectedAddressId(address.id)
        _uiState.update { it.copy(currentAddress = address) }
    }

    fun onSignOut() {
        if (_uiState.value.isSigningOut) return
        _uiState.update { it.copy(isSigningOut = true) }
        viewModelScope.launch {
            authRepository.signOut()
            _uiState.update { it.copy(isSigningOut = false) }
        }
    }
}
