package app.hearthlocate

import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * FCM wake-ups from the push relay (docs/PUSH.md). The relay sends only an opaque `event_id` plus generic text;
 * this fetches the real event and builds the notification here, so names and places never pass through Google.
 *
 * Firebase is configured from build-time values instead of google-services.json (see android/app/build.gradle.kts).
 * Without them [enabled] is false and the app relies on its live connection for alerts.
 */
object Push {
    val enabled get() = BuildConfig.FIREBASE_APP_ID.isNotEmpty() && BuildConfig.FIREBASE_API_KEY.isNotEmpty() &&
        BuildConfig.FIREBASE_PROJECT_ID.isNotEmpty() && BuildConfig.FIREBASE_SENDER_ID.isNotEmpty()

    fun init(ctx: android.content.Context) {
        if (!enabled || FirebaseApp.getApps(ctx).isNotEmpty()) return
        FirebaseApp.initializeApp(
            ctx,
            FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FIREBASE_APP_ID).setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID).setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID).build(),
        )
    }

    /** Fetch this device's FCM token and tell the server. Safe to call often; it is a cheap PATCH. */
    fun register(core: Core) {
        if (!enabled || core.creds.value == null) return
        FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
            // Reading `result` on a failed task throws, so check first (a bad key or no Play Services lands here).
            val token = if (t.isSuccessful) t.result else null
            if (token == null) core.note("Push: no FCM token (${t.exception?.message})") else send(core, token)
        }
    }

    fun send(core: Core, token: String) {
        core.scope.launch {
            runCatching { core.call("PATCH", "/v1/devices/me", JSONObject().put("push_provider", "fcm").put("push_target", token)) }
                .onSuccess { core.note("Push: registered") }
                .onFailure { core.note("Push: registration failed (${it.message})") }
        }
    }

    /** Build the alert for a pushed event, falling back to the relay's generic text if it can't be fetched. */
    suspend fun show(core: Core, eventId: String, title: String, body: String) {
        val event = runCatching { parseEvent(JSONObject(core.call("GET", "/v1/events/$eventId"))) }.getOrNull()
        if (event == null) return Notifier.generic(core.ctx, eventId, title, body)
        // A cold process has no member list yet, and the name comes from it.
        if (core.store.members.value.isEmpty()) runCatching { core.store.refreshMembers() }
        Notifier.maybeNotify(core, event)
    }
}

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = Push.send(core, token)

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        val id = d["event_id"] ?: return
        // The service gets a short window, so do the fetch inline rather than handing off to a coroutine.
        kotlinx.coroutines.runBlocking {
            Push.show(core, id, d["title"] ?: "Hearth Locate", d["body"] ?: "New activity")
        }
    }
}
