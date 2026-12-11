package com.minyadelivery.core.map

import android.content.Context
import com.minyadelivery.core.domain.GeoPoint

object BundledMapStyle {
    val MINYA_CENTER = GeoPoint(lat = 30.51193, lng = 31.34654)
    // Flat, north up, no tilt (docs/VISUAL_RULES.md, Map; the owner rejected tilt on 2026-12-11).
    const val OVERVIEW_PITCH = 0.0
    const val CLOSE_PITCH = 0.0
    const val MAX_PITCH = 0.0
    const val OVERVIEW_ZOOM = 14.75
    const val CLOSE_ZOOM = 16.2

    /** The customer's map follows their courier this close: the rider, not a drop. */
    const val FOLLOW_ZOOM = 16.6
    const val ATTRIBUTION_TEXT = "© OpenStreetMap contributors, Microsoft"

    private const val STYLE_ASSET_PATH = "map/style.json"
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

    fun loadOfflineStyleJson(context: Context): String {
        val raw = context.assets.open(STYLE_ASSET_PATH).bufferedReader(Charsets.UTF_8).use { it.readText() }
        return rewriteRelativeUrls(raw)
    }
}
