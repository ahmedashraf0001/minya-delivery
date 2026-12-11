package com.minyadelivery.customer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.AuthRepository
import com.minyadelivery.core.domain.PhoneRules
import com.minyadelivery.core.domain.SessionState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class CustomerHomeUiState(
    val formattedPhone: String = "",
    val isSigningOut: Boolean = false,
)

class CustomerHomeViewModel(
    private val authRepository: AuthRepository,
) : ViewModel() {

    private val isSigningOut = MutableStateFlow(false)

    val uiState: StateFlow<CustomerHomeUiState> = combine(
        authRepository.sessionState,
        isSigningOut,
    ) { sessionState, signingOut ->
        val phone = (sessionState as? SessionState.SignedIn)?.session?.phone.orEmpty()
        CustomerHomeUiState(
            formattedPhone = if (phone.isNotBlank()) PhoneRules.formatForDisplay(phone) else "",
            isSigningOut = signingOut,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000L),
        initialValue = CustomerHomeUiState(),
    )

    fun onSignOut() {
        if (isSigningOut.value) return
        isSigningOut.value = true
        viewModelScope.launch {
            authRepository.signOut()
            isSigningOut.value = false
        }
    }
}
