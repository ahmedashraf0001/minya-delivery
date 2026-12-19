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
    /** Commands given by one swipe share a group: an undo takes back the whole group. */
    val group: Any = Any(),
    /** How the order looks once this is done, before the server says so. Null result: the order is over. */
    val projection: (CourierOrder) -> CourierOrder? = { it },
) {
    val key: String = UUID.randomUUID().toString()

    /** True once a send failed for want of a network. */
    var offline: Boolean = false
}

/**
 * The courier's commands in the order they were given. They go one at a time, oldest first; a refusal drops that
 * command and the steps after it for the same order (they were built on it), but never a report or a moved pin. Pure: no clock, no network.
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

    /** Puts [command] in, taking the place of a waiting one of the same action and kind (a corrected price). */
    fun addOrReplace(command: QueuedCommand) {
        items.removeAll { it.orderId == command.orderId && it.action == command.action && it.tag == command.tag }
        items += command
    }

    /**
     * The server refused [command]: it goes, with the later steps of its order that were built on it. A report to the
     * office and a moved pin stand on their own and stay. Returns what was dropped.
     */
    fun refused(command: QueuedCommand): List<QueuedCommand> {
        val at = items.indexOf(command)
        val dropped = items.filterIndexed { i, it ->
            it === command || (it.orderId == command.orderId && i > at && it.action !in INDEPENDENT)
        }
        items.removeAll(dropped.toSet())
        return dropped
    }

    /** The last step, if still held at [nowMs], is taken back with the commands given together with it. */
    fun undo(nowMs: Long): List<QueuedCommand> {
        val last = items.lastOrNull()?.takeIf { it.readyAtMs > nowMs } ?: return emptyList()
        val together = items.filter { it.group === last.group }
        items.removeAll(together.toSet())
        return together
    }

    /** The command still in its undo hold, if any. */
    fun held(nowMs: Long): QueuedCommand? = items.lastOrNull()?.takeIf { it.readyAtMs > nowMs }

    fun clear() = items.clear()

    private companion object {
        val INDEPENDENT = setOf(CourierAction.REPORT_PROBLEM, CourierAction.MOVE_DROP)
    }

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
