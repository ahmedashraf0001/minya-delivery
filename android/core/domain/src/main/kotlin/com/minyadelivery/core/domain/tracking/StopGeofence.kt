package com.minyadelivery.core.domain.tracking

/**
 * Tells when the courier has really arrived at a stop: a precise fix ([maxAccuracyM] or better) inside [radiusM],
 * held for [dwellMs]. It only suggests: the courier still confirms. Fixes that are not precise are ignored
 * (they neither count nor break the stay); a precise fix outside the radius starts over.
 */
class StopGeofence(
    private val radiusM: Double = NEAR_STOP_M,
    private val dwellMs: Long = DWELL_MS,
    private val maxAccuracyM: Double = MAX_ACCURACY_M,
) {
    private var insideSinceMs: Long? = null

    /** True from the moment the stay is long enough until the courier leaves the radius. */
    var near: Boolean = false
        private set

    /** [distanceM] from the stop, the fix's [accuracyM] and its time [atMs]. Returns [near]. */
    fun update(distanceM: Double, accuracyM: Double, atMs: Long): Boolean {
        if (accuracyM > maxAccuracyM) return near
        if (distanceM > radiusM) {
            insideSinceMs = null
            near = false
            return false
        }
        val since = insideSinceMs ?: atMs.also { insideSinceMs = it }
        if (atMs - since >= dwellMs) near = true
        return near
    }

    fun reset() {
        insideSinceMs = null
        near = false
    }

    companion object {
        const val NEAR_STOP_M = 100.0
        const val DWELL_MS = 20_000L
        const val MAX_ACCURACY_M = 30.0
    }
}
