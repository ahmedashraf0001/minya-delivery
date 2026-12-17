package com.minyadelivery.core.map

import android.content.res.AssetManager
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Rect
import android.os.Build
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.minyadelivery.core.domain.tracking.normalizeDeg
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** map/sprites/couriers.json, written by map/scripts/build-sprites.mjs. */
@Serializable
internal data class RiderManifest(
    val sourceSize: Float,
    val frameWidth: Int,
    val frameHeight: Int,
    val cols: Int,
    val headings: Int,
    val canonicalHeadings: Int,
    val headingStepDeg: Int,
    /** How high the camera stood when the rider was drawn; 90 would be straight from above. */
    val cameraElevationDeg: Double,
    val leans: List<Int>,
    val anchor: List<Float>,
    val shadow: Shadow,
    val sheets: Map<String, Map<String, String>>,
) {
    @Serializable
    data class Shadow(
        val file: String,
        val width: Float,
        val height: Float,
        val sourceSize: Float,
        val offset: List<Float>,
    )

    /** [flip]: headings past 180 degrees are drawn as the mirror image. */
    data class Frame(val lean: Int, val index: Int, val flip: Boolean)

    /**
     * The map is seen from straight above, the rider from a slope, which squeezes north-south. This is the pose
     * whose picture points along a street that runs at [headingDeg] on the map.
     */
    private fun poseFor(headingDeg: Double): Double {
        val rad = Math.toRadians(headingDeg)
        return Math.toDegrees(atan2(sin(rad) * sin(Math.toRadians(cameraElevationDeg)), cos(rad)))
    }

    fun frameFor(headingDeg: Double, leanDeg: Double): Frame {
        val heading = (normalizeDeg(poseFor(headingDeg)) / headingStepDeg).roundToInt() % headings
        val flip = heading >= canonicalHeadings
        val lean = if (flip) -leanDeg else leanDeg
        return Frame(leans.minBy { abs(it - lean) }, if (flip) headings - heading else heading, flip)
    }
}

/** Reads single riders out of the sheets when they are needed: a whole sheet in memory would take 10 MB. */
internal class RiderSprites private constructor(
    val manifest: RiderManifest,
    val shadow: ImageBitmap,
    private val assets: AssetManager,
    private val scope: CoroutineScope,
    private val onReady: () -> Unit,
) {
    class Picture(val image: ImageBitmap, val flip: Boolean)

    private data class Key(val lost: Boolean, val lean: Int, val index: Int)

    private val pictures = LruCache<Key, ImageBitmap>(48)
    private val wanted = HashSet<Key>()
    private val sheets = HashMap<String, BitmapRegionDecoder>()
    private val reading = Dispatchers.Default.limitedParallelism(1)
    private var last: Picture? = null
    @Volatile private var closed = false

    /** The rider for this pose, or the one before it while the right one is being read. Main thread only. */
    fun picture(headingDeg: Double, leanDeg: Double, lost: Boolean): Picture? {
        val frame = manifest.frameFor(headingDeg, leanDeg)
        val key = Key(lost, frame.lean, frame.index)
        val ready = pictures[key]
        if (ready != null) return Picture(ready, frame.flip).also { last = it }
        if (wanted.add(key)) {
            scope.launch {
                val image = withContext(reading) { runCatching { read(key) }.getOrNull() }
                if (image != null) {
                    pictures.put(key, image)
                    onReady()
                }
                wanted -= key
            }
        }
        return last
    }

    /** Frees the sheet decoders; the screen calls it when the map leaves. */
    fun close() {
        // Not on [scope]: it ends with the screen. On [reading], so no decode is cut in half.
        CoroutineScope(reading).launch {
            closed = true
            sheets.values.forEach(BitmapRegionDecoder::recycle)
            sheets.clear()
        }
    }

    private fun read(key: Key): ImageBitmap {
        check(!closed) { "rider sprites closed" }
        val file = manifest.sheets.getValue(if (key.lost) "lost" else "free").getValue(key.lean.toString())
        val sheet = sheets.getOrPut(file) { assets.open(pathOf(file)).use(::openSheet) }
        val x = key.index % manifest.cols * manifest.frameWidth
        val y = key.index / manifest.cols * manifest.frameHeight
        return sheet.decodeRegion(Rect(x, y, x + manifest.frameWidth, y + manifest.frameHeight), null).asImageBitmap()
    }

    private fun openSheet(stream: java.io.InputStream): BitmapRegionDecoder = checkNotNull(
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            BitmapRegionDecoder.newInstance(stream)
        } else {
            @Suppress("DEPRECATION")
            BitmapRegionDecoder.newInstance(stream, false)
        },
    )

    companion object {
        private const val FOLDER = "map/sprites"
        private val json = Json { ignoreUnknownKeys = true }

        private fun pathOf(file: String) = "$FOLDER/${file.removePrefix("./")}"

        fun parse(text: String): RiderManifest = json.decodeFromString(text)

        suspend fun load(assets: AssetManager, scope: CoroutineScope, onReady: () -> Unit): RiderSprites =
            withContext(Dispatchers.IO) {
                val manifest = parse(assets.open("$FOLDER/couriers.json").bufferedReader().use { it.readText() })
                val shadow = assets.open(pathOf(manifest.shadow.file)).use { BitmapFactory.decodeStream(it) }
                RiderSprites(manifest, shadow.asImageBitmap(), assets, scope, onReady)
            }
    }
}
