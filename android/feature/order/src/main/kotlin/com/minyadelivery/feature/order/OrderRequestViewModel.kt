package com.minyadelivery.feature.order

import com.minyadelivery.core.media.PhotoProcessor
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.CreateOrderRequest
import com.minyadelivery.core.domain.CustomerAddress
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.ErrandKind
import com.minyadelivery.core.domain.GroceryItem
import com.minyadelivery.core.domain.OrderCategory
import com.minyadelivery.core.domain.Substitution
import com.minyadelivery.core.domain.GeoPoint
import com.minyadelivery.core.domain.MoneyFormatter
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.OrderDraft
import com.minyadelivery.core.domain.OrderDraftStore
import com.minyadelivery.core.domain.PaymentMethod
import com.minyadelivery.core.domain.ServiceInfo
import com.minyadelivery.core.domain.UploadStatus
import com.minyadelivery.core.domain.leavesOutcomeUnknown
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class OrderRequestUiState(
    val draft: OrderDraft = OrderDraft(idempotencyKey = UUID.randomUUID().toString()),
    val hintText: String? = null,
    val budgetText: String = "",
    val serviceInfo: ServiceInfo? = null,
    val addresses: List<CustomerAddress> = emptyList(),
    val isLoadingConfig: Boolean = true,
    val configError: Throwable? = null,
    val isSubmitting: Boolean = false,
    val submitError: Throwable? = null,
    val photoProcessingFailed: Boolean = false,
    val isProcessingPhoto: Boolean = false,
    val showMapPickerInStep2: Boolean = false,
    val sentOrderId: String? = null,
    /** The order had already arrived before the customer's last edit; the edit waits as a new draft. */
    val editKeptAsNewDraft: Boolean = false,
) {
    val selectedAddress: CustomerAddress?
        get() {
            val id = draft.selectedAddressId
            val exact = if (id != null) addresses.firstOrNull { it.id == id } else null
            return exact ?: addresses.firstOrNull { it.isInsideServiceArea }
        }

    val isBudgetValid: Boolean
        get() = draft.budgetPiastres > 0L

    val isBudgetAboveLimit: Boolean
        get() {
            val max = serviceInfo?.maxBudgetPiastres ?: return false
            return draft.budgetPiastres > max
        }

    val canProceedStep1: Boolean
        get() = draft.hasRequest && !isProcessingPhoto

    val canSubmit: Boolean
        get() {
            val svc = serviceInfo ?: return false
            val addr = selectedAddress ?: return false
            return !isSubmitting &&
                draft.hasRequest &&
                addr.isInsideServiceArea &&
                isBudgetValid &&
                !isBudgetAboveLimit &&
                draft.paymentMethod in svc.paymentMethods
        }
}

class OrderRequestViewModel(
    private val orderApi: OrderApi,
    private val draftStore: OrderDraftStore,
    initialHint: String? = null,
    /** A card was tapped on home: a draft with nothing in it takes [initialCategory] (null: anything else). */
    categoryChosen: Boolean = false,
    initialCategory: OrderCategory? = null,
    /** Frames a category's parts in the request text; null sends the words as typed (tests). */
    private val labels: RequestLabels? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {

    private val _uiState = MutableStateFlow(buildInitialState(initialHint, categoryChosen, initialCategory))
    val uiState: StateFlow<OrderRequestUiState> = _uiState.asStateFlow()

    init {
        loadConfig()
    }

    private fun buildInitialState(initialHint: String?, categoryChosen: Boolean, category: OrderCategory?): OrderRequestUiState {
        val stored = draftStore.load()
        val draft = when {
            stored == null -> freshDraft().copy(category = category).also(draftStore::save)
            categoryChosen && !stored.hasContent && stored.category != category -> stored.copy(category = category).also(draftStore::save)
            else -> stored
        }
        return OrderRequestUiState(
            draft = draft,
            hintText = initialHint?.takeIf { it.isNotBlank() },
            budgetText = budgetText(draft.budgetPiastres),
            showMapPickerInStep2 = draft.purchasePoint != null,
        )
    }

    private fun freshDraft() = OrderDraft(
        idempotencyKey = UUID.randomUUID().toString(),
        selectedAddressId = draftStore.loadSelectedAddressId(),
    )

    private fun budgetText(piastres: Long): String =
        if (piastres > 0L) MoneyFormatter.poundsText(piastres) else ""

    /** Every change of the draft goes through here: state first, then one save of the result. */
    private fun commit(transform: (OrderRequestUiState) -> OrderRequestUiState) {
        draftStore.update(_uiState.updateAndGet(transform).draft)
    }

    fun loadConfig() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingConfig = true, configError = null) }
            val svcDeferred = async { orderApi.getService() }
            val addrDeferred = async { orderApi.listAddresses() }
            val svcRes = svcDeferred.await()
            val addrRes = addrDeferred.await()

            val firstFailure = svcRes.exceptionOrNull() ?: addrRes.exceptionOrNull()
            if (firstFailure != null) {
                _uiState.update { it.copy(isLoadingConfig = false, configError = firstFailure) }
                return@launch
            }

            val svc = svcRes.getOrThrow()
            val addrs = addrRes.getOrThrow()
            commit { state ->
                val preferredMethod = if (state.draft.paymentMethod in svc.paymentMethods) {
                    state.draft.paymentMethod
                } else {
                    svc.paymentMethods.firstOrNull() ?: state.draft.paymentMethod
                }
                val currentAddrId = state.draft.selectedAddressId ?: draftStore.loadSelectedAddressId()
                val resolvedAddrId = addrs.firstOrNull { it.id == currentAddrId && it.isInsideServiceArea }?.id
                    ?: addrs.firstOrNull { it.isInsideServiceArea }?.id
                val clampedBudget = if (state.draft.budgetPiastres > svc.maxBudgetPiastres && svc.maxBudgetPiastres > 0L) {
                    svc.maxBudgetPiastres
                } else {
                    state.draft.budgetPiastres
                }
                val updatedDraft = state.draft.copy(
                    paymentMethod = preferredMethod,
                    selectedAddressId = resolvedAddrId,
                    budgetPiastres = clampedBudget,
                )
                state.copy(
                    draft = updatedDraft,
                    budgetText = budgetText(updatedDraft.budgetPiastres),
                    serviceInfo = svc,
                    addresses = addrs,
                    isLoadingConfig = false,
                    configError = null,
                )
            }
        }
    }

    fun onAddressChosen(address: CustomerAddress) {
        draftStore.saveSelectedAddressId(address.id)
        commit { state ->
            val updatedAddresses = if (state.addresses.any { it.id == address.id }) {
                state.addresses.map { if (it.id == address.id) address else it }
            } else {
                listOf(address) + state.addresses
            }
            state.copy(
                draft = state.draft.copy(selectedAddressId = address.id),
                addresses = updatedAddresses,
                submitError = null,
            )
        }
    }

    fun onRequestTextChanged(text: String) {
        val clipped = text.take(MoneyFormatter.MAX_REQUEST_TEXT_LENGTH)
        updateDraft { it.copy(requestText = clipped) }
    }

    /** Food: the restaurant is the purchase place; empty again means any place nearby. */
    fun onRestaurantChanged(text: String) {
        val clipped = text.take(MoneyFormatter.MAX_PLACE_TEXT_LENGTH)
        updateDraft { it.copy(purchasePlaceText = clipped, anyNearbyPlace = clipped.isBlank() && it.purchasePoint == null) }
    }

    /** Grocery: [index] equal to the list's size adds a line. */
    fun onGroceryItemChanged(index: Int, item: GroceryItem) {
        val clean = GroceryItem(item.name.take(ITEM_MAX_CHARS), item.quantity.take(QUANTITY_MAX_CHARS))
        updateDraft { draft ->
            val items = draft.groceryItems
            when {
                index < items.size -> draft.copy(groceryItems = items.toMutableList().also { it[index] = clean })
                index == items.size -> draft.copy(groceryItems = items + clean)
                else -> draft
            }
        }
    }

    fun onAddGroceryItem() {
        updateDraft { it.copy(groceryItems = it.groceryItems + GroceryItem()) }
    }

    fun onRemoveGroceryItem(index: Int) {
        updateDraft { draft -> draft.copy(groceryItems = draft.groceryItems.filterIndexed { i, _ -> i != index }) }
    }

    fun onSubstitutionChanged(value: Substitution) {
        updateDraft { it.copy(substitution = value) }
    }

    fun onVehicleChanged(text: String) {
        updateDraft { it.copy(vehicle = text.take(MoneyFormatter.MAX_PLACE_TEXT_LENGTH)) }
    }

    fun onErrandKindChanged(kind: ErrandKind) {
        updateDraft { it.copy(errandKind = kind) }
    }

    fun onSelectAnyNearby(anyNearby: Boolean) {
        commit { state ->
            val updated = if (anyNearby) {
                state.draft.copy(
                    anyNearbyPlace = true,
                    purchasePlaceText = "",
                    purchasePoint = null,
                )
            } else {
                state.draft.copy(anyNearbyPlace = false)
            }
            state.copy(
                draft = updated,
                showMapPickerInStep2 = if (anyNearby) false else state.showMapPickerInStep2,
            )
        }
    }

    fun onPurchasePlaceTextChanged(text: String) {
        val clipped = text.take(MoneyFormatter.MAX_PLACE_TEXT_LENGTH)
        updateDraft {
            it.copy(
                purchasePlaceText = clipped,
                anyNearbyPlace = if (clipped.isNotBlank()) false else it.anyNearbyPlace,
            )
        }
    }

    /** Opens or closes the full-screen shop map; closing keeps the point (clearing is [onClearPurchasePoint]). */
    fun onToggleStep2MapPicker(show: Boolean) {
        commit { state ->
            val updated = if (show) state.draft.copy(anyNearbyPlace = false) else state.draft
            state.copy(draft = updated, showMapPickerInStep2 = show)
        }
    }

    fun onPurchasePointPicked(point: GeoPoint) {
        updateDraft { it.copy(purchasePoint = point, anyNearbyPlace = false) }
    }

    fun onClearPurchasePoint() {
        commit { state ->
            val updated = state.draft.copy(purchasePoint = null)
            state.copy(draft = updated, showMapPickerInStep2 = false)
        }
    }

    fun onBudgetStep(deltaSteps: Int) {
        val maxLimit = _uiState.value.serviceInfo?.maxBudgetPiastres ?: Long.MAX_VALUE
        val current = _uiState.value.draft.budgetPiastres
        val next = (current + deltaSteps * MoneyFormatter.BUDGET_STEP_PIASTRES)
            .coerceAtLeast(MoneyFormatter.BUDGET_STEP_PIASTRES)
            .coerceAtMost(maxLimit)
        commit { state ->
            val updated = state.draft.copy(budgetPiastres = next)
            state.copy(
                draft = updated,
                budgetText = MoneyFormatter.poundsText(next),
                submitError = null,
            )
        }
    }

    fun onBudgetTextChanged(raw: String) {
        val cleaned = MoneyFormatter.normalizeDigits(raw).filter { it.isDigit() }.take(6)
        val parsed = MoneyFormatter.parsePoundsToPiastres(cleaned) ?: 0L
        commit { state ->
            val updated = state.draft.copy(budgetPiastres = parsed)
            state.copy(
                draft = updated,
                budgetText = cleaned,
                submitError = null,
            )
        }
    }

    fun onPaymentMethodSelected(method: PaymentMethod) {
        updateDraft { it.copy(paymentMethod = method) }
    }

    fun onNextStep() {
        val currentStep = _uiState.value.draft.step
        if (currentStep == 1 && !_uiState.value.canProceedStep1) return
        if (currentStep < 3) {
            updateDraft { it.copy(step = currentStep + 1) }
        }
    }

    fun onPreviousStep(): Boolean {
        val currentStep = _uiState.value.draft.step
        return if (currentStep > 1) {
            updateDraft { it.copy(step = currentStep - 1) }
            true
        } else {
            false
        }
    }

    /** Runs [process] here rather than on the screen, so a rotation does not cut it off half way. */
    fun onPhotoTaken(process: suspend () -> Result<DraftAttachment>) {
        if (_uiState.value.isProcessingPhoto) return
        _uiState.update { it.copy(isProcessingPhoto = true, photoProcessingFailed = false) }
        viewModelScope.launch {
            process().fold(
                onSuccess = ::addAttachment,
                onFailure = {
                    _uiState.update { it.copy(isProcessingPhoto = false, photoProcessingFailed = true) }
                },
            )
        }
    }

    private fun addAttachment(attachment: DraftAttachment) {
        var added = false
        commit { state ->
            added = state.draft.attachments.size < MoneyFormatter.MAX_ATTACHMENTS
            state.copy(
                draft = if (added) {
                    state.draft.copy(attachments = state.draft.attachments + attachment)
                } else {
                    state.draft
                },
                isProcessingPhoto = false,
                photoProcessingFailed = false,
            )
        }
        if (!added) PhotoProcessor.cleanupFile(attachment.localFilePath)
    }

    fun onRemoveAttachment(localId: String) {
        val removed = _uiState.value.draft.attachments.firstOrNull { it.localId == localId }
        if (removed != null) {
            PhotoProcessor.cleanupFile(removed.localFilePath)
        }
        updateDraft { draft ->
            draft.copy(attachments = draft.attachments.filterNot { it.localId == localId })
        }
    }

    fun onRetryAttachment(localId: String) {
        if (_uiState.value.isSubmitting) return
        viewModelScope.launch {
            _uiState.update { it.copy(submitError = null) }
            uploadSingleAttachment(localId)
        }
    }

    fun onClearDraft() {
        val old = _uiState.value.draft
        old.attachments.forEach { PhotoProcessor.cleanupFile(it.localFilePath) }
        val fresh = freshDraft()
        draftStore.replace(old.idempotencyKey, fresh)
        _uiState.update { state ->
            state.copy(
                draft = fresh,
                budgetText = "",
                submitError = null,
                showMapPickerInStep2 = false,
            )
        }
    }

    fun onSubmitOrder() {
        val snap = _uiState.value
        val svc = snap.serviceInfo ?: return
        val addr = snap.selectedAddress ?: return
        if (snap.isSubmitting || !snap.canSubmit) return

        viewModelScope.launch {
            _uiState.update { it.copy(isSubmitting = true, submitError = null) }

            // 1. Upload any pending or failed photos first (skipping already UPLOADED ones)
            val pendingIds = _uiState.value.draft.attachments
                .filter { it.status != UploadStatus.UPLOADED || it.remotePath.isNullOrBlank() }
                .map { it.localId }

            var anyUploadFailed = false
            for (localId in pendingIds) {
                if (!uploadSingleAttachment(localId)) anyUploadFailed = true
                if (_uiState.value.sentOrderId != null) return@launch
            }

            if (anyUploadFailed) {
                _uiState.update { it.copy(isSubmitting = false) }
                return@launch
            }

            // 2. The body goes to disk before it goes out, so even a killed app knows what it may have sent.
            val draft = _uiState.value.draft
            val request = CreateOrderRequest(
                cityId = svc.cityId,
                addressId = addr.id,
                requestText = composeRequestText(draft, labels),
                budgetPiastres = draft.budgetPiastres,
                paymentMethod = draft.paymentMethod,
                purchasePlaceText = draft.purchasePlaceText.trim().takeIf { it.isNotEmpty() && !draft.anyNearbyPlace },
                purchasePoint = draft.purchasePoint.takeIf { !draft.anyNearbyPlace },
                attachmentPaths = draft.attachments.mapNotNull { it.remotePath },
            )
            val sentBefore = request in draft.sentRequests
            commit { it.copy(draft = it.draft.copy(sentRequests = it.draft.sentRequests - request + request)) }
            withContext(ioDispatcher) { draftStore.flush() }

            orderApi.createOrder(draft.idempotencyKey, request).fold(
                onSuccess = { created -> finishSent(created.id) },
                onFailure = { err ->
                    if (err is ApiError.IdempotencyMismatch) {
                        openOrderSentBeforeEdit()
                    } else {
                        if (!sentBefore && !err.leavesOutcomeUnknown) {
                            commit { it.copy(draft = it.draft.copy(sentRequests = it.draft.sentRequests - request)) }
                        }
                        _uiState.update { it.copy(isSubmitting = false, submitError = err) }
                    }
                },
            )
        }
    }

    private fun finishSent(orderId: String) {
        val sent = _uiState.value.draft
        sent.attachments.forEach { PhotoProcessor.cleanupFile(it.localFilePath) }
        draftStore.replace(sent.idempotencyKey, null)
        _uiState.update { it.copy(isSubmitting = false, submitError = null, sentOrderId = orderId) }
    }

    /**
     * One key belongs to one order, whatever the customer edits after a lost answer. The key changes only
     * once the server has confirmed an order, so an edit either becomes that one order or is refused because
     * an earlier body already did, also when that earlier request lands late. Sending the earlier body again
     * then returns its order without creating anything.
     */
    private suspend fun openOrderSentBeforeEdit() {
        val draft = _uiState.value.draft
        var unresolved: Throwable = ApiError.IdempotencyMismatch()
        for (sent in draft.sentRequests.asReversed()) {
            val answer = orderApi.createOrder(draft.idempotencyKey, sent)
            val created = answer.getOrNull()
            if (created != null) {
                val edit = _uiState.value.draft.let { current ->
                    current.copy(
                        idempotencyKey = UUID.randomUUID().toString(),
                        sentRequests = emptyList(),
                        attachments = current.attachments.map {
                            it.copy(remotePath = null, status = UploadStatus.PENDING, progress = 0f)
                        },
                    )
                }
                draftStore.replace(draft.idempotencyKey, edit)
                _uiState.update {
                    it.copy(
                        draft = edit,
                        isSubmitting = false,
                        submitError = null,
                        sentOrderId = created.id,
                        editKeptAsNewDraft = true,
                    )
                }
                return
            }
            // Only a mismatch says "not this body". Anything else leaves the question open, so stop and say so.
            val err = answer.exceptionOrNull()
            if (err != null && err !is ApiError.IdempotencyMismatch) {
                unresolved = err
                break
            }
        }
        _uiState.update { it.copy(isSubmitting = false, submitError = unresolved) }
    }

    private suspend fun uploadSingleAttachment(localId: String): Boolean {
        val current = _uiState.value.draft.attachments.firstOrNull { it.localId == localId }
            ?: return true
        val idempotencyKey = _uiState.value.draft.idempotencyKey

        updateAttachment(localId) { it.copy(status = UploadStatus.UPLOADING, progress = 0.05f) }

        val file = File(current.localFilePath)
        val bytes = withContext(ioDispatcher) {
            runCatching { file.readBytes() }.getOrNull()
        }
        if (bytes == null || bytes.isEmpty()) {
            updateAttachment(localId) { it.copy(status = UploadStatus.FAILED, progress = 0f) }
            return false
        }

        val slotRes = orderApi.createUploadSlot(
            idempotencyKey = idempotencyKey,
            contentType = "image/jpeg",
            sizeBytes = bytes.size.toLong(),
        )
        val slot = slotRes.getOrElse { err ->
            updateAttachment(localId) { it.copy(status = UploadStatus.FAILED, progress = 0f) }
            if (err is ApiError.OrderAlreadyExists) {
                openOrderSentBeforeEdit()
            } else {
                _uiState.update { it.copy(submitError = err) }
            }
            return false
        }

        val putRes = orderApi.uploadPhotoBytes(
            uploadUrl = slot.uploadUrl,
            contentType = "image/jpeg",
            bytes = bytes,
            onProgress = { progress ->
                updateAttachment(localId, persist = false) {
                    it.copy(status = UploadStatus.UPLOADING, progress = progress.coerceIn(0.05f, 0.99f))
                }
            },
        )

        return putRes.fold(
            onSuccess = {
                updateAttachment(localId, persist = true) {
                    it.copy(
                        remotePath = slot.path,
                        status = UploadStatus.UPLOADED,
                        progress = 1f,
                    )
                }
                true
            },
            onFailure = {
                updateAttachment(localId, persist = true) {
                    it.copy(status = UploadStatus.FAILED, progress = 0f)
                }
                false
            },
        )
    }

    private fun updateAttachment(
        localId: String,
        persist: Boolean = true,
        transform: (DraftAttachment) -> DraftAttachment,
    ) {
        val change: (OrderRequestUiState) -> OrderRequestUiState = { state ->
            state.copy(
                draft = state.draft.copy(
                    attachments = state.draft.attachments.map { if (it.localId == localId) transform(it) else it },
                ),
            )
        }
        if (persist) commit(change) else _uiState.update(change)
    }

    private fun updateDraft(transform: (OrderDraft) -> OrderDraft) {
        commit { it.copy(draft = transform(it.draft), submitError = null) }
    }
}

private const val ITEM_MAX_CHARS = 80
private const val QUANTITY_MAX_CHARS = 30
