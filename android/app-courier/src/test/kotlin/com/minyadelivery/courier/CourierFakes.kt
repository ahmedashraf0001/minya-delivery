package com.minyadelivery.courier

import com.minyadelivery.core.domain.UploadSlot
import com.minyadelivery.core.domain.OrderState
import com.minyadelivery.core.domain.courier.CourierAction
import com.minyadelivery.core.domain.courier.CourierApi
import com.minyadelivery.core.domain.courier.CourierCommandPayload
import com.minyadelivery.core.domain.courier.CourierCommandResult
import com.minyadelivery.core.domain.courier.CourierCurrent
import com.minyadelivery.core.domain.courier.CourierLink
import com.minyadelivery.core.domain.courier.CourierLinkEvent
import com.minyadelivery.core.domain.courier.CourierPhotoKind
import com.minyadelivery.core.domain.courier.CourierShift
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow

internal class Sent(val key: String, val action: CourierAction, val version: Int, val payload: CourierCommandPayload)

internal class FakeCourierApi : CourierApi {
    var current = CourierCurrent(null, null, null)
    var currentCalls = 0
    val commands = mutableListOf<Sent>()
    val commandResults = ArrayDeque<Result<CourierCommandResult>>()
    var startCalls = 0
    var endCalls = 0
    val slots = mutableListOf<CourierPhotoKind>()
    var uploads = 0
    var slotResult: Result<UploadSlot>? = null

    override suspend fun current(): Result<CourierCurrent> {
        currentCalls++
        return Result.success(current)
    }

    override suspend fun startShift(): Result<CourierShift> {
        startCalls++
        return Result.success(CourierShift("s1", "c1", "t"))
    }

    override suspend fun endShift(): Result<Unit> {
        endCalls++
        return Result.success(Unit)
    }

    override suspend fun sendCommand(
        orderId: String,
        idempotencyKey: String,
        action: CourierAction,
        expectedVersion: Int,
        payload: CourierCommandPayload,
    ): Result<CourierCommandResult> {
        commands += Sent(idempotencyKey, action, expectedVersion, payload)
        return commandResults.removeFirstOrNull()
            ?: Result.success(CourierCommandResult(orderId, OrderState.ACCEPTED, expectedVersion + 1))
    }

    override suspend fun createUploadSlot(orderId: String, kind: CourierPhotoKind, contentType: String, sizeBytes: Long): Result<UploadSlot> {
        slots += kind
        return slotResult ?: Result.success(UploadSlot(orderId, "orders/$orderId/${kind.wireValue}-${slots.size}.jpg", "https://u", "t"))
    }

    override suspend fun uploadPhotoBytes(uploadUrl: String, contentType: String, bytes: ByteArray): Result<Unit> {
        uploads++
        return Result.success(Unit)
    }
}

internal class FakeCourierLink : CourierLink {
    val events = Channel<CourierLinkEvent>(Channel.UNLIMITED)
    val sent = mutableListOf<String>()
    var collectors = 0
    var open = false
    override fun events(): Flow<CourierLinkEvent> {
        collectors++
        return events.receiveAsFlow()
    }

    override fun send(frame: String): Boolean {
        if (!open) return false
        sent += frame
        return true
    }
}
