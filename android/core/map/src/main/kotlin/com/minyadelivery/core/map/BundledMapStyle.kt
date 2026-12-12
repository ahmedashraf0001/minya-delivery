package com.minyadelivery.core.map

import android.content.Context
import com.minyadelivery.core.domain.GeoPoint

object BundledMapStyle {
    val MINYA_CENTER = GeoPoint(lat = 30.51193, lng = 31.34654)
    const val OVERVIEW_ZOOM = 14.75
    const val CLOSE_ZOOM = 16.2
    const val ATTRIBUTION_TEXT = "© OpenStreetMap contributors"

    private const val STYLE_ASSET_PATH = "map/style.json"
    private const val NIGHT_STYLE_ASSET_PATH = "map/style-night.json"
    private const val ASSET_BASE = "asset://map"

    fun rewriteRelativeUrls(
        rawStyleJson: String,
        assetBase: String = ASSET_BASE,
    ): String {
        val base = assetBase.trimEnd('/')
        return rawStyleJson
            .replace("\"./sprites/", "\"$base/sprites/")
            .replace("\"./glyphs/", "\"$base/glyphs/")
            .replace("\"./data/", "\"$base/data/")
    }

    fun loadOfflineStyleJson(context: Context, night: Boolean = false): String {
        val raw = context.assets.open(if (night) NIGHT_STYLE_ASSET_PATH else STYLE_ASSET_PATH).bufferedReader(Charsets.UTF_8).use { it.readText() }
        return rewriteRelativeUrls(raw)
    }
}
