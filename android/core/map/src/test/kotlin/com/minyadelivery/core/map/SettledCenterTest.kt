package com.minyadelivery.core.map

import org.junit.Assert.assertEquals
import org.junit.Test

class SettledCenterTest {
    private class Clock {
        var now = 0L
        private val jobs = mutableListOf<Triple<Long, () -> Unit, BooleanArray>>()

        fun schedule(delayMs: Long, block: () -> Unit): () -> Unit {
            val cancelled = booleanArrayOf(false)
            jobs += Triple(now + delayMs, block, cancelled)
            return { cancelled[0] = true }
        }

        fun advance(ms: Long) {
            now += ms
            val due = jobs.filter { it.first <= now && !it.third[0] }
            jobs.removeAll(due.toSet())
            due.forEach { it.second() }
        }
    }

    private val clock = Clock()
    private val emitted = mutableListOf<Int>()
    private val gate = SettledCenter<Int>(300, clock::schedule) { emitted += it }

    @Test fun fingerDownAndIdleEmitsNothing() {
        gate.onFinger(true)
        gate.onCameraIdle(1)
        clock.advance(5_000)
        assertEquals(emptyList<Int>(), emitted)
    }

    @Test fun fingerUpIdleAndSettleEmitsOnce() {
        gate.onFinger(true)
        gate.onCameraIdle(1)
        gate.onFinger(false)
        clock.advance(299)
        assertEquals(emptyList<Int>(), emitted)
        clock.advance(1)
        clock.advance(5_000)
        assertEquals(listOf(1), emitted)
    }

    @Test fun movingAgainBeforeSettleEmitsNothing() {
        gate.onCameraIdle(1)
        clock.advance(200)
        gate.onCameraMoving()
        clock.advance(5_000)
        assertEquals(emptyList<Int>(), emitted)
    }

    @Test fun touchingAgainBeforeSettleCancelsThenLastIdleWins() {
        gate.onCameraIdle(1)
        clock.advance(200)
        gate.onFinger(true)
        clock.advance(5_000)
        assertEquals(emptyList<Int>(), emitted)
        gate.onCameraMoving()
        gate.onCameraIdle(2)
        gate.onFinger(false)
        clock.advance(300)
        assertEquals(listOf(2), emitted)
    }

    @Test fun closedEmitsNothing() {
        gate.onCameraIdle(1)
        gate.close()
        clock.advance(5_000)
        assertEquals(emptyList<Int>(), emitted)
    }
}
