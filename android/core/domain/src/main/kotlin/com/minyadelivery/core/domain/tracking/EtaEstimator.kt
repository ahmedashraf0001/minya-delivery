package com.minyadelivery.core.domain.tracking

/** When the courier gets there: [minutes] from now (at least 1) and the wall-clock [arrivesAtMs]. */
data class Eta(val minutes: Int, val arrivesAtMs: Long)

/**
 * How long the way ahead takes, from its length and the courier's recent real speed.
 * The speed is smoothed over the last fixes; stopped, or not known yet, it is the town's usual [defaultKmh].
 * Shared by the courier app and (later) the customer app.
 */
class EtaEstimator(
    private val defaultKmh: Double = DEFAULT_KMH,
    private val smoothing: Double = SMOOTHING,
) {
    private var smoothedMs: Double? = null

    /** The speed the estimate uses now, in km/h. */
    val kmh: Double
        get() = (smoothedMs?.times(3.6) ?: defaultKmh).coerceIn(MIN_KMH, MAX_KMH)

    /** One reported speed in m/s. A stopped bike (a red light, the shop's door) does not drag the estimate down. */
    fun addSpeed(speedMs: Double) {
        if (speedMs.isNaN() || speedMs < STOPPED_MS) return
        val previous = smoothedMs
        smoothedMs = if (previous == null) speedMs else previous + (speedMs - previous) * smoothing
    }

    fun estimate(remainingM: Double, nowMs: Long): Eta {
        val seconds = remainingM.coerceAtLeast(0.0) / (kmh / 3.6)
        val minutes = kotlin.math.ceil(seconds / 60.0).toInt().coerceAtLeast(1)
        return Eta(minutes, nowMs + (seconds * 1000).toLong())
    }

    fun reset() {
        smoothedMs = null
    }

    companion object {
        const val DEFAULT_KMH = 20.0
        const val MIN_KMH = 8.0
        const val MAX_KMH = 45.0
        const val SMOOTHING = 0.2

        /** Below this a bike is standing still. */
        const val STOPPED_MS = 1.5
    }
}
