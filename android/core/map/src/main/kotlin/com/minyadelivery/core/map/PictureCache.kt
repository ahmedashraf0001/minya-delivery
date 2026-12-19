package com.minyadelivery.core.map

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Pictures read on demand. [get] never blocks: it returns the picture if it is ready, else asks for it and returns
 * null. [onReady] runs on [scope] when a picture arrived, so the screen draws again.
 *
 * A failed read is tried again after [retryMs] and the screen is woken to ask again: a picture that failed once
 * must not stay missing until something else happens to move the map.
 */
internal class PictureCache<K : Any, T : Any>(
    private val scope: CoroutineScope,
    private val reading: CoroutineDispatcher,
    private val retryMs: Long,
    private val read: (K) -> T,
    private val onReady: () -> Unit,
    private val capacity: Int = 48,
) {
    private val pictures = object : LinkedHashMap<K, T>(capacity, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<K, T>) = this.size > capacity
    }
    private val wanted = HashSet<K>()
    private val failures = HashMap<K, Int>()
    @Volatile private var closed = false

    /** Main thread only, and [scope] must run on the main thread too: the maps here are not thread-safe. */
    fun get(key: K): T? {
        pictures[key]?.let { return it }
        if (!closed && wanted.add(key)) {
            scope.launch {
                val image = withContext(reading) { runCatching { read(key) }.getOrNull() }
                if (closed) return@launch
                if (image != null) {
                    pictures[key] = image
                    failures -= key
                    wanted -= key
                } else {
                    // Waits twice as long after each failure of the same key, at most [MAX_RETRY_MS].
                    val tries = (failures[key] ?: 0) + 1
                    failures[key] = tries
                    delay((retryMs shl (tries - 1).coerceAtMost(4)).coerceAtMost(MAX_RETRY_MS))
                    wanted -= key
                    if (closed) return@launch
                }
                // On success the picture is there; on failure the next draw asks again.
                onReady()
            }
        }
        return null
    }

    fun close() {
        closed = true
    }

    private companion object {
        const val MAX_RETRY_MS = 5_000L
    }
}
