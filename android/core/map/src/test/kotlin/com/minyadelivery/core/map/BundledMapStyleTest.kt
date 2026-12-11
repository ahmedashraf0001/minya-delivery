package com.minyadelivery.core.map

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BundledMapStyleTest {

    @Test
    fun rewritesRelativeAssetUrlsToOfflineAssetScheme() {
        val raw = """
            {
              "version": 8,
              "sprite": "./sprites/sprite",
              "glyphs": "./glyphs/{fontstack}/{range}.pbf",
              "sources": {
                "town": { "type": "geojson", "data": "./data/town.geojson" },
                "buildings": { "type": "geojson", "data": "./data/buildings.geojson" }
              }
            }
        """.trimIndent()

        val rewritten = BundledMapStyle.rewriteRelativeUrls(raw)

        assertTrue(rewritten.contains("\"asset://map/sprites/sprite\""))
        assertTrue(rewritten.contains("\"asset://map/glyphs/{fontstack}/{range}.pbf\""))
        assertTrue(rewritten.contains("\"asset://map/data/town.geojson\""))
        assertTrue(rewritten.contains("\"asset://map/data/buildings.geojson\""))
        assertFalse("Style must be strictly offline", rewritten.contains("http://"))
        assertFalse("Style must be strictly offline", rewritten.contains("https://"))
    }
}
