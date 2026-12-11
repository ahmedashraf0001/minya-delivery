package com.minyadelivery.feature.order

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class MyOrdersUiState(
    val orders: List<OrderSummary> = emptyList(),
    val isLoading: Boolean = true,
    val error: Throwable? = null,
)

class MyOrdersViewModel(
    private val orderApi: OrderApi,
) : ViewModel() {

    private val _uiState = MutableStateFlow(MyOrdersUiState())
    val uiState: StateFlow<MyOrdersUiState> = _uiState.asStateFlow()

    init {
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            orderApi.listOrders().fold(
                onSuccess = { list ->
                    _uiState.update { it.copy(orders = list, isLoading = false, error = null) }
                },
                onFailure = { err ->
                    _uiState.update { it.copy(isLoading = false, error = err) }
                },
            )
        }
    }
}
