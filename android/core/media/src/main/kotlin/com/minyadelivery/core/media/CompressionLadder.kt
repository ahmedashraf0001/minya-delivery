package com.minyadelivery.core.media

/**
 * The order of tries when a photo must fit in [run]'s byte limit without looking worse than it must:
 * each quality in turn (high to its floor); when none fits, a little fewer pixels and the qualities again.
 * Only when the picture cannot get smaller does the last-resort quality go out, whatever its size.
 *
 * Kept apart from [android.graphics.Bitmap] so the order is tested on the JVM.
 */
internal object CompressionLadder {
    /** Each step keeps 85% of each side (72% of the pixels): soft enough to stay sharp, few enough steps to be quick. */
    const val SHRINK = 0.85f

    fun run(
        maxBytes: Long,
        qualities: IntArray,
        lastResortQuality: Int,
        encode: (quality: Int) -> ByteArray,
        shrink: () -> Boolean,
    ): ByteArray {
        require(qualities.isNotEmpty())
        while (true) {
            for (q in qualities) {
                val bytes = encode(q)
                if (bytes.size.toLong() <= maxBytes) return bytes
            }
            if (!shrink()) return encode(lastResortQuality)
        }
    }
}
