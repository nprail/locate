package app.circlepin

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** What `beta.json` says about the newest build on `main`. */
data class Release(val versionCode: Long, val versionName: String, val apkUrl: String, val sha256: String, val notes: String) {
    companion object {
        fun parse(text: String): Release = JSONObject(text).let {
            Release(it.getLong("versionCode"), it.getString("versionName"), it.getString("apk"), it.getString("sha256"), it.optString("notes"))
        }
    }
}

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    data class Available(val release: Release) : UpdateState
    data object Downloading : UpdateState
    data class Failed(val message: String) : UpdateState
}

/**
 * Beta channel for APKs sideloaded from GitHub. android.yml publishes `beta.json` and the signed APK to a rolling
 * "beta" prerelease on every push to `main`; this checks it, downloads the APK, checks its SHA-256 and hands it to the
 * system installer. Android itself only accepts it if it is signed with the same key as the installed app.
 * Off for debug builds, Play installs (Play updates those) and builds without BuildConfig.UPDATE_URL.
 */
object Updater {
    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state

    fun enabled(ctx: Context): Boolean {
        if (BuildConfig.DEBUG || BuildConfig.UPDATE_URL.isEmpty()) return false
        val installer = if (Build.VERSION.SDK_INT >= 30) ctx.packageManager.getInstallSourceInfo(ctx.packageName).installingPackageName
        else @Suppress("DEPRECATION") ctx.packageManager.getInstallerPackageName(ctx.packageName)
        return installer != "com.android.vending"
    }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("circlepin", Context.MODE_PRIVATE)

    /** The newest beta the user waved away from the launch popup; it stays quiet until a newer one arrives. */
    fun dismissedCode(ctx: Context): Long = prefs(ctx).getLong("update_dismissed", 0)
    fun dismiss(ctx: Context, release: Release) = prefs(ctx).edit().putLong("update_dismissed", release.versionCode).apply()

    @Suppress("DEPRECATION")
    fun installedVersionCode(ctx: Context): Long = ctx.packageManager.getPackageInfo(ctx.packageName, 0).longVersionCode

    suspend fun check(ctx: Context) {
        if (_state.value == UpdateState.Checking || _state.value == UpdateState.Downloading) return
        _state.value = UpdateState.Checking
        _state.value = try {
            val latest = withContext(Dispatchers.IO) {
                Api.http.newCall(Request.Builder().url(BuildConfig.UPDATE_URL).build()).execute().use { r ->
                    if (!r.isSuccessful) throw IOException("Update check failed (${r.code})")
                    Release.parse(r.body!!.string())
                }
            }
            if (latest.versionCode > installedVersionCode(ctx)) UpdateState.Available(latest) else UpdateState.UpToDate
        } catch (e: Exception) {
            UpdateState.Failed(e.message ?: "Update check failed")
        }
    }

    /** Downloads [release] and opens the installer. Sends the user to the "install unknown apps" switch first if needed. */
    suspend fun install(ctx: Context, release: Release) {
        if (!ctx.packageManager.canRequestPackageInstalls()) {
            ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        _state.value = UpdateState.Downloading
        try {
            val apk = withContext(Dispatchers.IO) {
                val dir = File(ctx.cacheDir, "updates").apply { deleteRecursively(); mkdirs() }
                val file = File(dir, "circlepin.apk")
                val sha = MessageDigest.getInstance("SHA-256")
                Api.http.newCall(Request.Builder().url(release.apkUrl).build()).execute().use { r ->
                    if (!r.isSuccessful) throw IOException("Download failed (${r.code})")
                    r.body!!.byteStream().use { input ->
                        file.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            while (true) { val n = input.read(buf); if (n < 0) break; out.write(buf, 0, n); sha.update(buf, 0, n) }
                        }
                    }
                }
                if (sha.digest().joinToString("") { "%02x".format(it) } != release.sha256.lowercase()) {
                    file.delete(); throw IOException("Downloaded file does not match the published checksum")
                }
                file
            }
            val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.updates", apk)
            ctx.startActivity(
                Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            _state.value = UpdateState.Available(release)
        } catch (e: Exception) {
            _state.value = UpdateState.Failed(e.message ?: "Download failed")
        }
    }
}
