package com.minyadelivery.core.media

import org.junit.Assert.assertEquals
import org.junit.Test

class CompressionLadderTest {
    /** A fake picture: its size in bytes grows with the side and with the quality. */
    private class Picture(var side: Int, val minSide: Int) {
        val tries = mutableListOf<Pair<Int, Int>>()
        fun encode(q: Int): ByteArray {
            tries += side to q
            return ByteArray(side * q)
        }
        fun shrink(): Boolean {
            if (side <= minSide) return false
            side = maxOf(minSide, (side * CompressionLadder.SHRINK).toInt())
            return true
        }
    }

    private fun Picture.run(max: Long) =
        CompressionLadder.run(max, intArrayOf(86, 80, 74), 68, ::encode, ::shrink)

    @Test
    fun aSmallPictureGoesOutAtTheTopQualityAtFullSize() {
        val p = Picture(1600, 960)
        assertEquals(1600 * 86, p.run(200_000).size)
        assertEquals(listOf(1600 to 86), p.tries)
    }

    @Test
    fun qualityStopsAtItsFloorAndThenThePictureGetsSlightlySmaller() {
        val p = Picture(1600, 960)
        // 1600 px does not fit even at 74; 1360 px does at 86.
        val bytes = p.run(1360L * 86)
        assertEquals(listOf(1600 to 86, 1600 to 80, 1600 to 74, 1360 to 86), p.tries)
        assertEquals(1360 * 86, bytes.size)
        // Never below the floor while there is room to shrink.
        assertEquals(74, p.tries.minOf { it.second })
    }

    @Test
    fun atTheSmallestSizeTheLastResortGoesOutWhateverItWeighs() {
        val p = Picture(1000, 960)
        val bytes = p.run(10)
        assertEquals(960 to 68, p.tries.last())
        assertEquals(960 * 68, bytes.size)
    }
}
