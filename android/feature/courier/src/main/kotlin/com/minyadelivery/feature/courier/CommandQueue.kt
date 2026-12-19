package com.minyadelivery.feature.courier

import com.minyadelivery.core.domain.CourierAction
import com.minyadelivery.core.domain.CourierOrder
import java.util.UUID

/**
 * One command of the courier, waiting to go to the server. It keeps its idempotency [key] until the server answers,
 * so a retry never does the work twice. It is held until [readyAtMs] so the courier can undo it.
 */
class QueuedCommand(
    val action: CourierAction,
    val orderId: String,
    var version: Int,
    val payload: Map<String, Any>,
    val readyAtMs: Long,
    /** Tells two commands of one action apart (two problems of different kinds, two different shops). */
    val tag: String = "",
    /** How the order looks once this is done, before the server says so. Null result: the order is over. */
    val projection: (CourierOrder) -> CourierOrder? = { it },
) {
    val key: String = UUID.randomUUID().toString()

    /** True once a send failed for want of a network. */
    var offline: Boolean = false
}

/**
 * The courier's commands in the order they were given. They go one at a time, oldest first; a refusal drops that
 * command and everything after it for the same order (they were built on it). Pure: no clock, no network.
 */
class CommandQueue {
    private val items = ArrayList<QueuedCommand>()

    val size: Int get() = items.size

    val all: List<QueuedCommand> get() = items.toList()

    /** False (nothing added) when the same action of the same order is already waiting: a double tap. */
    fun add(command: QueuedCommand): Boolean {
        if (items.any { it.orderId == command.orderId && it.action == command.action && it.tag == command.tag }) return false
        items += command
        return true
    }

    /** The command to send now: the oldest, once its hold is over. */
    fun next(nowMs: Long): QueuedCommand? = items.firstOrNull()?.takeIf { it.readyAtMs <= nowMs }

    /** The server accepted [command]; later ones of that order continue from [newVersion]. */
    fun done(command: QueuedCommand, newVersion: Int) {
        items.remove(command)
        items.filter { it.orderId == command.orderId }.forEach { it.version = newVersion }
    }

    /** The server refused [command]: it goes, with every later command of its order. Returns what was dropped. */
    fun refused(command: QueuedCommand): List<QueuedCommand> {
        val dropped = items.filter { it === command || (it.orderId == command.orderId && items.indexOf(it) > items.indexOf(command)) }
        items.removeAll(dropped.toSet())
        return dropped
    }

    /** The last step, if still held at [nowMs], is taken back with the commands given together with it. */
    fun undo(nowMs: Long): List<QueuedCommand> {
        val last = items.lastOrNull()?.takeIf { it.readyAtMs > nowMs } ?: return emptyList()
        val together = items.filter { it.orderId == last.orderId && it.readyAtMs == last.readyAtMs }
        items.removeAll(together.toSet())
        return together
    }

    /** The command still in its undo hold, if any. */
    fun held(nowMs: Long): QueuedCommand? = items.lastOrNull()?.takeIf { it.readyAtMs > nowMs }

    /** The earliest moment something becomes ready to send, null when empty. */
    fun nextReadyAtMs(): Long? = items.firstOrNull()?.readyAtMs

    fun clear() = items.clear()

    /** [order] with every waiting command of it applied in order: what the courier should see. Null: it is over. */
    fun shown(order: CourierOrder): CourierOrder? {
        var shown: CourierOrder? = order
        for (command in items) {
            if (command.orderId != order.id) continue
            shown = shown?.let(command.projection) ?: return null
        }
        return shown
    }
}
