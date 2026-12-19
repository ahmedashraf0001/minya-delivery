package com.minyadelivery.core.map

/**
 * Tells the screen where the map stopped, and only once the person is done: finger up, camera idle, and
 * [settleMs] without a new touch or move. A touch or a move cancels the wait. Main thread only.
 *
 * [schedule] runs a block after a delay and returns what cancels it (a Handler on the phone, a fake clock in tests).
 */
internal class SettledCenter<T : Any>(
    private val settleMs: Long,
    private val schedule: (delayMs: Long, block: () -> Unit) -> () -> Unit,
    private val emit: (T) -> Unit,
) {
    private var fingerDown = false
    private var idleAt: T? = null
    private var cancelPending: (() -> Unit)? = null

    fun onFinger(down: Boolean) {
        fingerDown = down
        if (down) cancelWait() else arm()
    }

    /** The camera started to move, by a finger or by the app. */
    fun onCameraMoving() {
        idleAt = null
        cancelWait()
    }

    fun onCameraIdle(center: T) {
        idleAt = center
        arm()
    }

    /** The map leaves the screen: nothing may be emitted after this. */
    fun close() {
        idleAt = null
        cancelWait()
    }

    private fun arm() {
        cancelWait()
        val center = idleAt ?: return
        if (fingerDown) return
        cancelPending = schedule(settleMs) {
            cancelPending = null
            if (!fingerDown && idleAt == center) {
                idleAt = null
                emit(center)
            }
        }
    }

    private fun cancelWait() {
        cancelPending?.invoke()
        cancelPending = null
    }

    companion object {
        const val SETTLE_MS = 300L
    }
}
