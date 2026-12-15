package com.minyadelivery.feature.order

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.CreateAddressRequest
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.ServiceAreaCheck
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.map.BundledMapStyle
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.math.abs

enum class AddressScreenMode {
    LIST,
    ADD_NEW,
}

sealed interface AreaCheckUiState {
    data object Idle : AreaCheckUiState
    data object Checking : AreaCheckUiState
    data class Inside(val zoneName: String, val deliveryFeePiastres: Long) : AreaCheckUiState
    data object Outside : AreaCheckUiState
    data class Error(val error: Throwable) : AreaCheckUiState
}

data class DeliveryAddressUiState(
    val mode: AddressScreenMode = AddressScreenMode.LIST,
    val serviceInfo: ServiceInfo? = null,
    val addresses: List<CustomerAddress> = emptyList(),
    val selectedAddressId: String? = null,
    val isLoading: Boolean = true,
    val loadError: Throwable? = null,
    // New address picker state
    val pickedPoint: GeoPoint = BundledMapStyle.MINYA_CENTER,
    val moveToPoint: GeoPoint? = null,
    val moveRequestKey: Int = 0,
    val areaCheck: AreaCheckUiState = AreaCheckUiState.Idle,
    val streetInput: String = "",
    val landmarkInput: String = "",
    val isSaving: Boolean = false,
    val saveError: Throwable? = null,
    @StringRes val locationNotice: Int? = null,
    val isLocating: Boolean = false,
) {
    val canSaveNewAddress: Boolean
        get() = areaCheck is AreaCheckUiState.Inside &&
            streetInput.trim().isNotEmpty() &&
            !isSaving &&
            serviceInfo != null
}

class DeliveryAddressViewModel(
    private val orderApi: OrderApi,
    private val draftStore: OrderDraftStore,
    startInAddMode: Boolean = false,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        DeliveryAddressUiState(
            mode = if (startInAddMode) AddressScreenMode.ADD_NEW else AddressScreenMode.LIST,
            selectedAddressId = draftStore.loadSelectedAddressId(),
        ),
    )
    val uiState: StateFlow<DeliveryAddressUiState> = _uiState.asStateFlow()

    private var areaCheckJob: Job? = null
    private var streetAutoFilled = false
    private var landmarkAutoFilled = false
    private var pendingAutoFillFallback = false

    init {
        loadAddressesAndService()
    }

    fun loadAddressesAndService() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, loadError = null) }
            val svcDeferred = async { orderApi.getService() }
            val addrDeferred = async { orderApi.listAddresses() }
            val svcRes = svcDeferred.await()
            val addrRes = addrDeferred.await()

            val failure = svcRes.exceptionOrNull() ?: addrRes.exceptionOrNull()
            if (failure != null) {
                _uiState.update { it.copy(isLoading = false, loadError = failure) }
                return@launch
            }

            val svc = svcRes.getOrThrow()
            val addrs = addrRes.getOrThrow()
            val shouldOpenAdd = _uiState.value.mode == AddressScreenMode.ADD_NEW || addrs.isEmpty()
            _uiState.update { state ->
                state.copy(
                    serviceInfo = svc,
                    addresses = addrs,
                    mode = if (shouldOpenAdd) AddressScreenMode.ADD_NEW else AddressScreenMode.LIST,
                    isLoading = false,
                    loadError = null,
                )
            }
            if (shouldOpenAdd) {
                checkArea(_uiState.value.pickedPoint)
            }
        }
    }

    fun onOpenAddNew() {
        streetAutoFilled = false
        landmarkAutoFilled = false
        pendingAutoFillFallback = false
        _uiState.update {
            it.copy(
                mode = AddressScreenMode.ADD_NEW,
                streetInput = "",
                landmarkInput = "",
                saveError = null,
                locationNotice = null,
            )
        }
        checkArea(_uiState.value.pickedPoint)
    }

    fun onBackToList(): Boolean {
        return if (_uiState.value.mode == AddressScreenMode.ADD_NEW && _uiState.value.addresses.isNotEmpty()) {
            _uiState.update { it.copy(mode = AddressScreenMode.LIST, saveError = null) }
            true
        } else {
            false
        }
    }

    fun onMapCenterChanged(point: GeoPoint) {
        val current = _uiState.value
        val samePoint = abs(point.lat - current.pickedPoint.lat) < 1e-5 &&
            abs(point.lng - current.pickedPoint.lng) < 1e-5
        if (samePoint && current.areaCheck !is AreaCheckUiState.Idle && current.areaCheck !is AreaCheckUiState.Error) {
            return
        }
        pendingAutoFillFallback = false
        _uiState.update { it.copy(pickedPoint = point, saveError = null) }
        checkArea(point)
    }

    fun onLocationPermissionDenied() {
        _uiState.update {
            it.copy(
                isLocating = false,
                locationNotice = R.string.order_address_location_denied,
            )
        }
    }

    fun onLocationFetchStarted() {
        _uiState.update { it.copy(isLocating = true, locationNotice = null) }
    }

    fun onLocationResolved(point: GeoPoint?, street: String? = null, landmark: String? = null) {
        if (point == null) {
            _uiState.update {
                it.copy(
                    isLocating = false,
                    locationNotice = R.string.order_address_location_failed,
                )
            }
            return
        }
        val cleanStreet = street?.trim()?.take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH)?.takeIf { it.isNotEmpty() }
        val cleanLandmark = landmark?.trim()?.take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH)?.takeIf { it.isNotEmpty() }
        pendingAutoFillFallback = cleanStreet == null

        _uiState.update { state ->
            val nextStreet = if (cleanStreet != null && (state.streetInput.isBlank() || streetAutoFilled)) {
                streetAutoFilled = true
                cleanStreet
            } else {
                state.streetInput
            }
            val nextLandmark = if (cleanLandmark != null && (state.landmarkInput.isBlank() || landmarkAutoFilled)) {
                landmarkAutoFilled = true
                cleanLandmark
            } else {
                state.landmarkInput
            }
            state.copy(
                isLocating = false,
                locationNotice = null,
                pickedPoint = point,
                moveToPoint = point,
                moveRequestKey = state.moveRequestKey + 1,
                streetInput = nextStreet,
                landmarkInput = nextLandmark,
            )
        }
        checkArea(point)
    }

    fun onStreetChanged(text: String) {
        streetAutoFilled = false
        pendingAutoFillFallback = false
        _uiState.update { it.copy(streetInput = text.take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH), saveError = null) }
    }

    fun onLandmarkChanged(text: String) {
        landmarkAutoFilled = false
        _uiState.update { it.copy(landmarkInput = text.take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH), saveError = null) }
    }

    fun onSaveNewAddress(onSaved: (CustomerAddress) -> Unit) {
        val snap = _uiState.value
        val svc = snap.serviceInfo ?: return
        val inside = snap.areaCheck as? AreaCheckUiState.Inside ?: return
        if (!snap.canSaveNewAddress) return

        viewModelScope.launch {
            _uiState.update { it.copy(isSaving = true, saveError = null) }
            val result = orderApi.createAddress(
                CreateAddressRequest(
                    cityId = svc.cityId,
                    point = snap.pickedPoint,
                    street = snap.streetInput.trim(),
                    landmark = snap.landmarkInput.trim().takeIf { it.isNotEmpty() },
                ),
            )
            result.fold(
                onSuccess = { created ->
                    val saved = CustomerAddress(
                        id = created.id,
                        street = created.street,
                        landmark = created.landmark,
                        point = snap.pickedPoint,
                        zoneName = inside.zoneName,
                        deliveryFeePiastres = inside.deliveryFeePiastres,
                    )
                    draftStore.saveSelectedAddressId(saved.id)
                    _uiState.update { state ->
                        state.copy(
                            isSaving = false,
                            selectedAddressId = saved.id,
                            addresses = listOf(saved) + state.addresses.filterNot { it.id == saved.id },
                        )
                    }
                    onSaved(saved)
                },
                onFailure = { err ->
                    _uiState.update { it.copy(isSaving = false, saveError = err) }
                },
            )
        }
    }

    fun onSelectSavedAddress(address: CustomerAddress, onSelected: (CustomerAddress) -> Unit) {
        if (!address.isInsideServiceArea) return
        draftStore.saveSelectedAddressId(address.id)
        _uiState.update { it.copy(selectedAddressId = address.id) }
        onSelected(address)
    }

    private fun checkArea(point: GeoPoint) {
        val cityId = _uiState.value.serviceInfo?.cityId ?: return
        areaCheckJob?.cancel()
        areaCheckJob = viewModelScope.launch {
            _uiState.update { it.copy(areaCheck = AreaCheckUiState.Checking) }
            orderApi.checkServiceArea(cityId = cityId, point = point).fold(
                onSuccess = { res ->
                    val mapped = when (res) {
                        is ServiceAreaCheck.Inside -> AreaCheckUiState.Inside(
                            zoneName = res.zoneName,
                            deliveryFeePiastres = res.deliveryFeePiastres,
                        )

                        ServiceAreaCheck.Outside -> AreaCheckUiState.Outside
                    }
                    _uiState.update { state ->
                        val fallbackStreet = if (
                            mapped is AreaCheckUiState.Inside &&
                            pendingAutoFillFallback &&
                            (state.streetInput.isBlank() || streetAutoFilled)
                        ) {
                            streetAutoFilled = true
                            pendingAutoFillFallback = false
                            mapped.zoneName.trim().take(MoneyFormatter.MAX_ADDRESS_FIELD_LENGTH)
                        } else {
                            state.streetInput
                        }
                        state.copy(areaCheck = mapped, streetInput = fallbackStreet)
                    }
                },
                onFailure = { err ->
                    _uiState.update { it.copy(areaCheck = AreaCheckUiState.Error(err)) }
                },
            )
        }
    }
}
