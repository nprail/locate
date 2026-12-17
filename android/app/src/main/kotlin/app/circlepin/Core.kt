package app.circlepin

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant

/**
 * App-wide state, created once in [CirclePinApp]. The activity and the location service both use it,
 * so sign-in state, the live store and the upload queue are shared and survive the UI closing.
 */
class Core(val ctx: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val creds = MutableStateFlow(Vault.load(ctx))
    val onboarded = MutableStateFlow(ctx.getSharedPreferences("circlepin", Context.MODE_PRIVATE).getBoolean("onboarded", false))
    val store = Store(this)
    val queue = UploadQueue(this)

    // Shown in Diagnostics.
    val lastFix = MutableStateFlow<Fix?>(null)
    val lastFixSource = MutableStateFlow<String?>(null)
    val locationRunning = MutableStateFlow(false)
    val log = MutableStateFlow<List<String>>(emptyList())

    /** Set by the activity so notifications can stay quiet while the app is on screen. */
    val visibleFlow = MutableStateFlow(false)
    var visible: Boolean
        get() = visibleFlow.value
        set(v) { visibleFlow.value = v }

    /** An invite link opened from outside the app, to prefill the join form. */
    val pendingInvite = MutableStateFlow<InviteLink?>(null)

    val me get() = store.members.value.firstOrNull { it.id == creds.value?.userId }

    fun note(msg: String) {
        Log.i("CirclePin", msg)
        val t = java.time.LocalTime.now().withNano(0)
        log.update { (listOf("$t  $msg") + it).take(40) }
    }

    fun finishOnboarding() {
        ctx.getSharedPreferences("circlepin", Context.MODE_PRIVATE).edit().putBoolean("onboarded", true).apply()
        onboarded.value = true
    }

    private val deviceJson get() = JSONObject().put("name", Build.MODEL).put("platform", "android")

    /** Authenticated call. A 401 means this device's token was revoked: sign out. */
    suspend fun call(method: String, path: String, body: JSONObject? = null): String {
        val c = creds.value ?: throw ApiError(401, "unauthorized", "Not signed in")
        try {
            return Api.send(c.server, method, path, c.token, body)
        } catch (e: ApiError) {
            if (e.status == 401) signOut(remote = false)
            throw e
        }
    }

    /** Is this a CirclePin server we can use? Returns the config, or throws. */
    suspend fun checkServer(server: String): JSONObject = JSONObject(Api.send(server, "GET", "/v1/config"))

    private fun adopt(server: String, text: String) {
        val j = JSONObject(text)
        val c = Credentials(server, j.getString("token"), j.getJSONObject("user").getString("id"))
        Vault.save(ctx, c)
        creds.value = c
        start()
    }

    suspend fun signIn(server: String, username: String, password: String) {
        val body = JSONObject().put("username", username).put("password", password).put("device", deviceJson)
        adopt(server, Api.send(server, "POST", "/v1/auth/login", body = body))
    }

    suspend fun join(server: String, invite: String, name: String, username: String, password: String) {
        val body = JSONObject().put("name", name).put("username", username).put("password", password).put("device", deviceJson)
        adopt(server, Api.send(server, "POST", "/v1/invites/$invite/accept", body = body))
    }

    /** Called when the app starts (or after sign-in): connect live updates, start sharing. */
    fun start() {
        if (creds.value == null) return
        store.start()
        reportPermission()
        Push.register(this)
        LocationService.startIfAllowed(ctx)
    }

    fun signOut(remote: Boolean = true) {
        val c = creds.value ?: return
        creds.value = null
        Vault.clear(ctx)
        ctx.stopService(Intent(ctx, LocationService::class.java))
        store.stop()
        queue.clear()
        locationRunning.value = false
        if (remote) scope.launch { runCatching { Api.send(c.server, "POST", "/v1/auth/logout", c.token) } }
    }

    suspend fun setPaused(paused: Boolean) {
        val m = parseMember(JSONObject(call("PUT", "/v1/me/sharing", JSONObject().put("paused", paused))))
        store.replace(m)
        if (paused) queue.clear() else LocationService.startIfAllowed(ctx)
    }

    /** Tell the server our permission level, even when no positions are flowing. */
    fun reportPermission() {
        val p = Sys.locationName(ctx) ?: return
        scope.launch {
            runCatching { call("PATCH", "/v1/devices/me", JSONObject().put("location_permission", p)) }
        }
    }

    fun nowIso(): String = Instant.now().toString()
}
