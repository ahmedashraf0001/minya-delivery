package com.minyadelivery.core.map

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Matrix
import android.graphics.Rect
import android.util.Log
import android.util.LruCache
import kotlin.math.abs
import kotlin.math.roundToInt
import org.json.JSONObject

enum class RiderLook(val wire: String) {
    /** The customer's courier while positions arrive. */
    BUSY("busy"),

    /** No position for a while: grey. */
    LOST("lost"),
}

/** The parts of `map/sprites/couriers.json` a client needs (see map/README.md). */
data class RiderManifest(
    val sourceSize: Double,
    val frameWidth: Int,
    val frameHeight: Int,
    val cols: Int,
    val headings: Int,
    val canonicalHeadings: Int,
    val headingStepDeg: Double,
    val leans: List<Int>,
    val anchorX: Double,
    val anchorY: Double,
    val shadowFile: String,
    val shadowWidth: Double,
    val shadowHeight: Double,
    val shadowSourceSize: Double,
    val shadowOffsetX: Double,
    val shadowOffsetY: Double,
    val sheets: Map<String, Map<Int, String>>,
)

data class RiderFrame(val lean: Int, val col: Int, val row: Int, val flip: Boolean)

/** Same choice as the dashboard: headings past the canonical half are the mirror image. */
fun pickRiderFrame(m: RiderManifest, headingDeg: Double, leanDeg: Double): RiderFrame {
    val norm = ((headingDeg % 360) + 360) % 360
    val idx = (norm / m.headingStepDeg).roundToInt() % m.headings
    val flip = idx >= m.canonicalHeadings
    val canonical = if (flip) m.headings - idx else idx
    val wantLean = if (flip) -leanDeg else leanDeg
    val lean = m.leans.minByOrNull { abs(it - wantLean) } ?: 0
    return RiderFrame(lean = lean, col = canonical % m.cols, row = canonical / m.cols, flip = flip)
}

/**
 * Cuts single rider frames out of the sheets in the app's assets, at the size they are drawn,
 * keeping only a few in memory. Whole sheets are never decoded.
 */
class RiderSprites private constructor(
    private val context: Context,
    val manifest: RiderManifest,
    /** Nominal rider size S in pixels on this screen. */
    private val nominalPx: Int,
) {
    private val decoders = HashMap<String, BitmapRegionDecoder>()
    private val frames = LruCache<String, Bitmap>(FRAME_CACHE)

    val frameDrawWidthPx: Int get() = (nominalPx * manifest.frameWidth / manifest.sourceSize).roundToInt().coerceAtLeast(1)
    val frameDrawHeightPx: Int get() = (nominalPx * manifest.frameHeight / manifest.sourceSize).roundToInt().coerceAtLeast(1)

    fun frameKey(look: RiderLook, frame: RiderFrame): String =
        "rider-${look.wire}-${frame.lean}-${frame.col}-${frame.row}-${if (frame.flip) 1 else 0}"

    /** The frame at drawing size, or null when its sheet cannot be read. */
    fun frameBitmap(look: RiderLook, frame: RiderFrame): Bitmap? {
        val key = frameKey(look, frame)
        frames.get(key)?.let { return it }
        val file = manifest.sheets[look.wire]?.get(frame.lean) ?: return null
        val decoder = decoderFor(file) ?: return null
        val rect = Rect(
            frame.col * manifest.frameWidth,
            frame.row * manifest.frameHeight,
            (frame.col + 1) * manifest.frameWidth,
            (frame.row + 1) * manifest.frameHeight,
        )
        val raw = try {
            synchronized(decoder) { decoder.decodeRegion(rect, BitmapFactory.Options()) }
        } catch (e: Exception) {
            Log.w(TAG, "Rider frame could not be cut", e)
            null
        } ?: return null
        val matrix = Matrix().apply {
            postScale(
                (if (frame.flip) -1f else 1f) * frameDrawWidthPx / raw.width,
                frameDrawHeightPx.toFloat() / raw.height,
            )
        }
        val sized = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
        if (sized !== raw) raw.recycle()
        sized.density = context.resources.displayMetrics.densityDpi
        frames.put(key, sized)
        return sized
    }

    /** The ground shadow at drawing size, or null. */
    fun shadowBitmap(): Bitmap? = try {
        context.assets.open(assetPath(manifest.shadowFile)).use { BitmapFactory.decodeStream(it) }?.let { raw ->
            val w = (nominalPx * manifest.shadowWidth / manifest.shadowSourceSize).roundToInt().coerceAtLeast(1)
            val h = (nominalPx * manifest.shadowHeight / manifest.shadowSourceSize).roundToInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(raw, w, h, true).also {
                if (it !== raw) raw.recycle()
                it.density = context.resources.displayMetrics.densityDpi
            }
        }
    } catch (e: Exception) {
        Log.w(TAG, "Rider shadow could not be read", e)
        null
    }

    fun release() {
        frames.evictAll()
        decoders.values.forEach { it.recycle() }
        decoders.clear()
    }

    private fun decoderFor(file: String): BitmapRegionDecoder? = decoders[file] ?: try {
        context.assets.open(assetPath(file)).use { input ->
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                BitmapRegionDecoder.newInstance(input)
            } else {
                @Suppress("DEPRECATION")
                BitmapRegionDecoder.newInstance(input, false)
            }
        }
    } catch (e: Exception) {
        Log.w(TAG, "Rider sheet $file could not be opened", e)
        null
    }?.also { decoders[file] = it }

    companion object {
        private const val TAG = "RiderSprites"
        private const val FRAME_CACHE = 24
        private const val SPRITES_DIR = "map/sprites/"

        private fun assetPath(relative: String): String = SPRITES_DIR + relative.removePrefix("./")

        /** Reads the manifest; null when it is missing or broken, and then no rider is drawn. */
        fun load(context: Context, nominalPx: Int): RiderSprites? = try {
            val text = context.assets.open(SPRITES_DIR + "couriers.json").bufferedReader().use { it.readText() }
            RiderSprites(context.applicationContext, parseManifest(JSONObject(text)), nominalPx)
        } catch (e: Exception) {
            Log.w(TAG, "Rider manifest could not be read", e)
            null
        }

        private fun parseManifest(o: JSONObject): RiderManifest {
            val anchor = o.getJSONArray("anchor")
            val shadow = o.getJSONObject("shadow")
            val offset = shadow.getJSONArray("offset")
            val leansJson = o.getJSONArray("leans")
            val sheetsJson = o.getJSONObject("sheets")
            val sheets = HashMap<String, Map<Int, String>>()
            for (state in sheetsJson.keys()) {
                val byLean = sheetsJson.getJSONObject(state)
                sheets[state] = byLean.keys().asSequence().associate { it.toInt() to byLean.getString(it) }
            }
            return RiderManifest(
                sourceSize = o.getDouble("sourceSize"),
                frameWidth = o.getInt("frameWidth"),
                frameHeight = o.getInt("frameHeight"),
                cols = o.getInt("cols"),
                headings = o.getInt("headings"),
                canonicalHeadings = o.optInt("canonicalHeadings", o.getInt("headings")),
                headingStepDeg = o.getDouble("headingStepDeg"),
                leans = List(leansJson.length()) { leansJson.getInt(it) },
                anchorX = anchor.getDouble(0),
                anchorY = anchor.getDouble(1),
                shadowFile = shadow.getString("file"),
                shadowWidth = shadow.getDouble("width"),
                shadowHeight = shadow.getDouble("height"),
                shadowSourceSize = shadow.optDouble("sourceSize", o.getDouble("sourceSize")),
                shadowOffsetX = offset.getDouble(0),
                shadowOffsetY = offset.getDouble(1),
                sheets = sheets,
            )
        }
    }
}
