package com.minyadelivery.core.map

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.delay
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class PictureCacheTest {
    private suspend fun until(what: () -> Boolean) = withTimeout(5_000) { while (!what()) delay(5) }

    @Test fun aFailedReadIsAskedAgainAndTheScreenIsWoken() = runBlocking {
        val tries = AtomicInteger()
        val wakes = AtomicInteger()
        val scope = CoroutineScope(Job() + Dispatchers.Unconfined)
        val cache = PictureCache<String, String>(scope, Dispatchers.IO, 10, { if (tries.incrementAndGet() < 3) error("disk") else "rider" }, { wakes.incrementAndGet() })
        assertNull(cache.get("a"))
        // Every wake is a redraw, and a redraw asks again.
        until { wakes.get() >= 1 }
        var got: String? = null
        withTimeout(5_000) {
            while (got == null) {
                got = cache.get("a")
                delay(5)
            }
        }
        assertEquals("rider", got)
        assertEquals(3, tries.get())
        scope.coroutineContext[Job]!!.cancel()
    }

    @Test fun aReadyPictureWakesTheScreenOnce() = runBlocking {
        val wakes = AtomicInteger()
        val scope = CoroutineScope(Job() + Dispatchers.Unconfined)
        val cache = PictureCache<String, String>(scope, Dispatchers.IO, 10, { "rider" }, { wakes.incrementAndGet() })
        assertNull(cache.get("a"))
        until { wakes.get() == 1 }
        assertEquals("rider", cache.get("a"))
        assertEquals(1, wakes.get())
        scope.coroutineContext[Job]!!.cancel()
    }

    @Test fun nothingIsReadOrWokenAfterClose() = runBlocking {
        val reads = AtomicInteger()
        val wakes = AtomicInteger()
        val scope = CoroutineScope(Job() + Dispatchers.Unconfined)
        val cache = PictureCache<String, String>(scope, Dispatchers.IO, 10, { reads.incrementAndGet().toString() }, { wakes.incrementAndGet() })
        cache.close()
        assertNull(cache.get("a"))
        delay(100)
        assertEquals(0, reads.get())
        assertEquals(0, wakes.get())
        scope.coroutineContext[Job]!!.cancel()
    }
}
