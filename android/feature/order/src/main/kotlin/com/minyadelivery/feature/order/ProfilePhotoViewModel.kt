package com.minyadelivery.feature.order

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.minyadelivery.core.domain.ApiError
import com.minyadelivery.core.domain.OrderApi
import com.minyadelivery.core.domain.PhotoSource
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class PhotoProblem { BAD_PICTURE, OFFLINE, FAILED }

data class ProfilePhotoUiState(
    /** The picture couriers see, as bytes to draw; null shows the plain person. */
    val image: ByteArray? = null,
    val source: PhotoSource = PhotoSource.NONE,
    val loading: Boolean = true,
    val busy: Boolean = false,
    val problem: PhotoProblem? = null,
) {
    override fun equals(other: Any?) = other is ProfilePhotoUiState && other.image.contentEquals(image) &&
        other.source == source && other.loading == loading && other.busy == busy && other.problem == problem

    override fun hashCode() = (image?.contentHashCode() ?: 0) * 31 + source.hashCode() + busy.hashCode() + (problem?.hashCode() ?: 0)
}

/** The customer's profile photo on the account screen: what couriers see, changing it, removing it. */
class ProfilePhotoViewModel(private val api: OrderApi) : ViewModel() {
    private val _state = MutableStateFlow(ProfilePhotoUiState())
    val state: StateFlow<ProfilePhotoUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            api.myPhoto()
                .onSuccess { photo ->
                    val bytes = photo.url?.let { api.downloadImage(it).getOrNull() }
                    _state.update { it.copy(image = bytes, source = if (bytes == null) PhotoSource.NONE else photo.source, loading = false) }
                }
                .onFailure { _state.update { it.copy(loading = false) } }
        }
    }

    /** [prepare] turns the picked picture into the square JPEG (off the main thread); then it goes up. */
    fun onPicked(prepare: suspend () -> Result<ByteArray>) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            val jpeg = prepare().getOrElse {
                _state.update { it.copy(busy = false, problem = PhotoProblem.BAD_PICTURE) }
                return@launch
            }
            api.setMyPhoto(jpeg)
                // Show the very bytes that went up: no second download.
                .onSuccess { _state.update { it.copy(image = jpeg, source = PhotoSource.UPLOADED, busy = false) } }
                .onFailure { error -> _state.update { it.copy(busy = false, problem = problemOf(error)) } }
        }
    }

    fun remove() {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            api.removeMyPhoto()
                .onSuccess { _state.update { it.copy(image = null, source = PhotoSource.NONE, busy = false) } }
                .onFailure { error -> _state.update { it.copy(busy = false, problem = problemOf(error)) } }
        }
    }

    fun dismissProblem() = _state.update { it.copy(problem = null) }

    private fun problemOf(error: Throwable) =
        if (error is ApiError.Offline || error is ApiError.Timeout) PhotoProblem.OFFLINE else PhotoProblem.FAILED
}
