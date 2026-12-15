package app.circlepin

import android.content.Context
import android.util.Base64
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** A non-2xx answer from the server: `{error, message}`. */
class ApiError(val status: Int, val code: String, message: String) : Exception(message)

/** Plain HTTP client for the CirclePin API. Network failures surface as IOException. */
object Api {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    /** Live WebSocket: no read timeout (the server pings every 30 s). */
    val ws: OkHttpClient = http.newBuilder().readTimeout(0, TimeUnit.SECONDS).build()

    private val jsonType = "application/json".toMediaType()

    /** Returns the response body text ("" for 204). */
    suspend fun send(server: String, method: String, path: String, token: String? = null, body: JSONObject? = null): String =
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url(server.trimEnd('/') + path)
                .method(method, if (method == "GET") null else (body?.toString() ?: "{}").toRequestBody(jsonType))
            token?.let { req.header("Authorization", "Bearer $it") }
            http.newCall(req.build()).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) {
                    val j = runCatching { JSONObject(text) }.getOrNull()
                    throw ApiError(r.code, j?.optString("error") ?: "http_${r.code}", j?.optString("message") ?: "Server error (${r.code})")
                }
                text
            }
        }

    /** GET returning raw bytes (profile photos). */
    suspend fun getBytes(server: String, path: String, token: String): ByteArray = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(server.trimEnd('/') + path).header("Authorization", "Bearer $token").build()
        http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, "http_${r.code}", "Server error (${r.code})")
            r.body!!.bytes()
        }
    }

    /** PUT raw bytes instead of JSON (profile photos). */
    suspend fun putBytes(server: String, path: String, token: String, bytes: ByteArray, contentType: String) = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(server.trimEnd('/') + path).header("Authorization", "Bearer $token")
            .put(bytes.toRequestBody(contentType.toMediaType())).build()
        http.newCall(req).execute().use { r ->
            if (!r.isSuccessful) {
                val j = runCatching { JSONObject(r.body?.string().orEmpty()) }.getOrNull()
                throw ApiError(r.code, j?.optString("error") ?: "http_${r.code}", j?.optString("message") ?: "Server error (${r.code})")
            }
        }
    }

    /** http://host → ws://host/v1/live */
    fun liveUrl(server: String) = server.trimEnd('/').replaceFirst("http", "ws") + "/v1/live"

    /** What people type: "family.example.com" → "https://family.example.com". */
    fun normalizeServer(input: String): String {
        val s = input.trim().trimEnd('/')
        return if (s.startsWith("http://") || s.startsWith("https://")) s else "https://$s"
    }
}

class Credentials(val server: String, val token: String, val userId: String)

/** Stores credentials in app-private prefs; the token is encrypted with an Android Keystore key. */
object Vault {
    private const val ALIAS = "circlepin_token"
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("circlepin_vault", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return gen.generateKey()
    }

    fun save(ctx: Context, c: Credentials) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val blob = cipher.iv + cipher.doFinal(c.token.toByteArray())
        prefs(ctx).edit()
            .putString("server", c.server).putString("user", c.userId)
            .putString("token", Base64.encodeToString(blob, Base64.NO_WRAP)).apply()
    }

    fun load(ctx: Context): Credentials? = runCatching {
        val p = prefs(ctx)
        val blob = Base64.decode(p.getString("token", null) ?: return null, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            .apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, blob.copyOfRange(0, 12))) }
        Credentials(p.getString("server", null)!!, String(cipher.doFinal(blob.copyOfRange(12, blob.size))), p.getString("user", null)!!)
    }.getOrNull()

    fun clear(ctx: Context) = prefs(ctx).edit().clear().apply()
}
