package com.minyadelivery.core.domain.tracking

import org.junit.Assert.assertEquals
import org.junit.Test

class ReconnectPolicyTest {
    @Test
    fun fullJitterCappedAtThirtySeconds() {
        assertEquals(4_000L, ReconnectPolicy.delayMs(0, 1.0))
        assertEquals(16_000L, ReconnectPolicy.delayMs(2, 1.0))
        assertEquals(30_000L, ReconnectPolicy.delayMs(10, 1.0))
        assertEquals(0L, ReconnectPolicy.delayMs(5, 0.0))
    }

    @Test
    fun closeCodes() {
        assertEquals(AfterClose.Stop, ReconnectPolicy.afterClose(4001))
        assertEquals(AfterClose.Retry(0, resetAttempts = true), ReconnectPolicy.afterClose(4003))
        assertEquals(AfterClose.Retry(60_000, resetAttempts = false), ReconnectPolicy.afterClose(4002))
        assertEquals(AfterClose.Retry(60_000, resetAttempts = false), ReconnectPolicy.afterClose(4008))
        assertEquals(AfterClose.Retry(0, resetAttempts = false), ReconnectPolicy.afterClose(1006))
    }
}
