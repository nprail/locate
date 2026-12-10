package app.hearthlocate

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.LruCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.time.Instant

/**
 * Profile photos. The server needs the bearer token to serve them, so they are fetched here and kept in memory by
 * member id and `avatarAt`: a new photo has a new key, so nothing is ever stale.
 */
object Avatars {
    private val cache = LruCache<String, Bitmap>(64)

    private fun key(id: String, at: Instant?) = at?.let { "$id|$it" }

    fun cached(id: String, at: Instant?): Bitmap? = key(id, at)?.let(cache::get)

    suspend fun load(id: String, at: Instant?): Bitmap? {
        val k = key(id, at) ?: return null
        val v = at!!.toEpochMilli()
        cache.get(k)?.let { return it }
        val c = core.creds.value ?: return null
        val bmp = runCatching { Api.getBytes(c.server, "/v1/members/$id/avatar?v=$v", c.token).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull()
        if (bmp != null) cache.put(k, bmp)
        return bmp
    }

    /** Centre-crop the picked image to a square and shrink to 256 px, as a JPEG small enough for the server's limit. */
    fun jpegFrom(ctx: Context, uri: Uri): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 256) sample *= 2
        val src = ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return null
        // BitmapFactory ignores the EXIF orientation, and re-encoding drops it, so turn the pixels upright first.
        val turn = when (ctx.contentResolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        val upright = if (turn == 0f) src else Bitmap.createBitmap(src, 0, 0, src.width, src.height, Matrix().apply { postRotate(turn) }, true)
        val side = minOf(upright.width, upright.height)
        val square = Bitmap.createBitmap(upright, (upright.width - side) / 2, (upright.height - side) / 2, side, side)
        val out = ByteArrayOutputStream()
        Bitmap.createScaledBitmap(square, 256, 256, true).compress(Bitmap.CompressFormat.JPEG, 85, out)
        return out.toByteArray()
    }

    /** Upload the picked image as my photo. The household sees it over the live connection. */
    suspend fun set(ctx: Context, uri: Uri) {
        val jpeg = withContext(Dispatchers.Default) { jpegFrom(ctx, uri) } ?: throw ApiError(0, "bad_image", "Couldn't read that photo")
        val c = core.creds.value ?: return
        Api.putBytes(c.server, "/v1/me/avatar", c.token, jpeg, "image/jpeg")
        core.store.refreshMembers()
    }

    suspend fun remove() {
        core.call("DELETE", "/v1/me/avatar")
        core.store.refreshMembers()
    }
}
