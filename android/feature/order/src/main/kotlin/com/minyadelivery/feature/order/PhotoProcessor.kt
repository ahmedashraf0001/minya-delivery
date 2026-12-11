package com.minyadelivery.feature.order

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
 * and compresses picked or captured photos to strictly < 2 MB in a persistent draft directory.
 */
object PhotoProcessor {
    private const val MAX_SIDE_PX = 1600
    private const val TARGET_MAX_BYTES = 1_900_000L // safely below 2 MB limit

    suspend fun processUri(context: Context, uri: Uri): Result<DraftAttachment> = withContext(Dispatchers.IO) {
        runCatching {
            val resolver = context.contentResolver
            val orientation = resolver.openInputStream(uri)?.use { stream ->
                runCatching {
                    ExifInterface(stream).getAttributeInt(
                        ExifInterface.TAG_ORIENTATION,
                        ExifInterface.ORIENTATION_NORMAL,
                    )
                }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            } ?: ExifInterface.ORIENTATION_NORMAL

            // First pass: bounds only
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Invalid image" }

            val sampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, MAX_SIDE_PX)
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) }
                ?: error("Could not decode image")

            val upright = applyOrientation(decoded, orientation)
            if (upright !== decoded) decoded.recycle()

            var current = scaleDownIfNeeded(upright, MAX_SIDE_PX)
            if (current !== upright) upright.recycle()

            val jpegBytes = compressUnderLimit(current)
            current.recycle()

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

    private fun compressUnderLimit(source: Bitmap): ByteArray {
        val qualities = intArrayOf(85, 75, 65, 55, 45)
        var working = source
        var needsRecycle = false
        try {
            repeat(3) {
                for (q in qualities) {
                    val out = ByteArrayOutputStream()
                    working.compress(Bitmap.CompressFormat.JPEG, q, out)
                    val bytes = out.toByteArray()
                    if (bytes.size.toLong() <= TARGET_MAX_BYTES) {
                        return bytes
                    }
                }
                val smaller = Bitmap.createScaledBitmap(
                    working,
                    (working.width * 0.72f).toInt().coerceAtLeast(320),
                    (working.height * 0.72f).toInt().coerceAtLeast(320),
                    true,
                )
                if (needsRecycle) working.recycle()
                working = smaller
                needsRecycle = true
            }
            val finalOut = ByteArrayOutputStream()
            working.compress(Bitmap.CompressFormat.JPEG, 40, finalOut)
            return finalOut.toByteArray()
        } finally {
            if (needsRecycle) working.recycle()
        }
    }
}
