package com.minyadelivery.core.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import com.minyadelivery.core.domain.DraftAttachment
import com.minyadelivery.core.domain.DraftPhotoFolders
import com.minyadelivery.core.domain.MoneyFormatter
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/**
 * Decodes, rotates upright, strips ALL EXIF/GPS metadata (by re-encoding fresh pixels to JPEG),
 * and compresses picked or captured photos in a persistent draft directory.
 *
 * Compression keeps the photo looking like the photo: JPEG quality never goes below 74 to save bytes.
 * A photo still too big gets slightly fewer pixels instead (smoothly filtered), which costs far less sharpness than
 * blocky low-quality JPEG. A typical phone photo comes out at 1600 px, quality 86, about 250–600 KB.
 */
object PhotoProcessor {
    private const val MAX_SIDE_PX = 1600
    private const val MIN_SIDE_PX = 960
    /** Light enough for slow mobile data; the server takes up to 2 MB. */
    private const val TARGET_MAX_BYTES = 1_200_000L
    private val QUALITIES = intArrayOf(86, 80, 74)
    private const val LAST_RESORT_QUALITY = 68

    /** Profile photos: a centred square, small enough to load instantly on a courier's map. */
    const val AVATAR_SIDE_PX = 512
    private const val AVATAR_MAX_BYTES = 400_000L
    private val AVATAR_QUALITIES = intArrayOf(88, 82, 76)

    suspend fun processUri(context: Context, uri: Uri): Result<DraftAttachment> = withContext(Dispatchers.IO) {
        runCatching {
            val upright = decodeUpright(context, uri, MAX_SIDE_PX)
            val current = scaleDownIfNeeded(upright, MAX_SIDE_PX)
            if (current !== upright) upright.recycle()

            val jpegBytes = compressUnderLimit(current, TARGET_MAX_BYTES, QUALITIES, MIN_SIDE_PX)

            require(jpegBytes.size.toLong() < MoneyFormatter.MAX_PHOTO_BYTES) {
                "Compressed image exceeds 2 MB limit"
            }

            coroutineContext.ensureActive()
            val dir = File(context.filesDir, DraftPhotoFolders.IN_FILES_DIR).apply { mkdirs() }
            val localId = UUID.randomUUID().toString()
            val outFile = File(dir, "$localId.jpg")
            outFile.writeBytes(jpegBytes)

            DraftAttachment(
                localId = localId,
                localFilePath = outFile.absolutePath,
                sizeBytes = outFile.length(),
            )
        }
    }

    /**
     * A profile photo: upright, no metadata, the centred square of the picture at [AVATAR_SIDE_PX] px, JPEG at
     * high quality (usually 40–90 KB). Nothing is written to disk.
     */
    suspend fun processAvatar(context: Context, uri: Uri): Result<ByteArray> = withContext(Dispatchers.IO) {
        runCatching {
            // Decode at about twice the final size, so the last downscale is smooth.
            val upright = decodeUpright(context, uri, AVATAR_SIDE_PX * 2)
            val side = minOf(upright.width, upright.height)
            val square = Bitmap.createBitmap(upright, (upright.width - side) / 2, (upright.height - side) / 2, side, side)
            if (square !== upright) upright.recycle()
            val sized = if (side > AVATAR_SIDE_PX) {
                Bitmap.createScaledBitmap(square, AVATAR_SIDE_PX, AVATAR_SIDE_PX, true).also { if (it !== square) square.recycle() }
            } else {
                square
            }
            coroutineContext.ensureActive()
            compressUnderLimit(sized, AVATAR_MAX_BYTES, AVATAR_QUALITIES, minSide = 256)
        }
    }

    /** Decodes [uri] with the largest power-of-two sampling that keeps both sides at least [atLeastSide], upright. */
    private fun decodeUpright(context: Context, uri: Uri, atLeastSide: Int): Bitmap {
        val resolver = context.contentResolver
        val orientation = resolver.openInputStream(uri)?.use { stream ->
            runCatching {
                ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Invalid image" }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, atLeastSide)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) }
            ?: error("Could not decode image")
        val upright = applyOrientation(decoded, orientation)
        if (upright !== decoded) decoded.recycle()
        return upright
    }

    fun cleanupFile(path: String) {
        runCatching { File(path).delete() }
    }

    fun createTempCameraFile(context: Context): File {
        val dir = File(context.cacheDir, DraftPhotoFolders.IN_CACHE_DIR).apply { mkdirs() }
        return File(dir, "capture_${UUID.randomUUID()}.jpg")
    }

    private fun calculateInSampleSize(width: Int, height: Int, maxSide: Int): Int {
        var sample = 1
        var w = width
        var h = height
        while (w / 2 >= maxSide || h / 2 >= maxSide) {
            w /= 2
            h /= 2
            sample *= 2
        }
        return sample
    }

    private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }

    private fun scaleDownIfNeeded(bitmap: Bitmap, maxSide: Int): Bitmap {
        val maxDim = maxOf(bitmap.width, bitmap.height)
        if (maxDim <= maxSide) return bitmap
        val ratio = maxSide.toFloat() / maxDim.toFloat()
        val targetW = (bitmap.width * ratio).toInt().coerceAtLeast(1)
        val targetH = (bitmap.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
    }

    /** See [CompressionLadder]: quality first, down to its floor, then a little smaller, never blocky. */
    private fun compressUnderLimit(source: Bitmap, maxBytes: Long, qualities: IntArray, minSide: Int): ByteArray {
        var working = source
        try {
            return CompressionLadder.run(
                maxBytes = maxBytes,
                qualities = qualities,
                lastResortQuality = LAST_RESORT_QUALITY,
                encode = { q ->
                    val out = ByteArrayOutputStream()
                    working.compress(Bitmap.CompressFormat.JPEG, q, out)
                    out.toByteArray()
                },
                shrink = {
                    val shortSide = minOf(working.width, working.height)
                    if (shortSide <= minSide) {
                        false
                    } else {
                        val factor = maxOf(CompressionLadder.SHRINK, minSide.toFloat() / shortSide)
                        val smaller = Bitmap.createScaledBitmap(
                            working,
                            (working.width * factor).toInt().coerceAtLeast(1),
                            (working.height * factor).toInt().coerceAtLeast(1),
                            true,
                        )
                        working.recycle()
                        working = smaller
                        true
                    }
                },
            )
        } finally {
            working.recycle()
        }
    }
}
