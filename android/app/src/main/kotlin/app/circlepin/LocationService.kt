package app.circlepin

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import java.time.Instant

/**
 * Foreground service that shares this phone's location. The persistent notification is what keeps
 * Android from killing it, and it makes sharing visible (nothing is shared silently).
 *
 * Accuracy adapts: while moving (> 1 m/s) it asks for GPS every 10 s, even if the phone has stopped, so other people's
 * maps learn quickly that it did; when still for 3 minutes (also checked by a timer, in case callbacks stop) it drops to network positioning, woken only by 50 m of movement, and only
 * uploads after moving 30 m or every 10 minutes. GPS is used only while moving, or when there is no network provider.
 * It also listens passively, so fixes other apps ask for are free.
 */
class LocationService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var lm: LocationManager
    private var watch: Job? = null
    private var listening = false
    private var moving = false
    private var lastMovingAt = 0L
    private var lastSent: Fix? = null
    private var lastSeen: Fix? = null
    private var settle: Job? = null

    private val listener = object : LocationListener {
        override fun onLocationChanged(l: Location) = handle(l)
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) { core.note("Location provider $provider turned off") }
        @Deprecated("Deprecated in Java") override fun onStatusChanged(p: String?, s: Int, e: Bundle?) {}
    }

    override fun onCreate() {
        super.onCreate()
        lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (core.creds.value == null || !Sys.anyLocation(this)) { stopSelf(); return START_NOT_STICKY }
        val n = Notifier.sharing(this, "Sharing your location")
        if (android.os.Build.VERSION.SDK_INT >= 29) startForeground(Notifier.SHARING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        else startForeground(Notifier.SHARING_ID, n)

        watch?.cancel()
        watch = scope.launch {
            // Follow my paused flag (changes from the Me tab, or from the web app on another device).
            combine(core.creds, core.store.members) { c, ms -> c?.let { ms.firstOrNull { m -> m.id == it.userId }?.isPaused } }
                .distinctUntilChanged()
                .collect { paused ->
                    if (paused == true) { stopUpdates(); notify("Sharing paused") } else { startUpdates(); notify("Sharing your location") }
                }
        }
        return START_STICKY
    }

    private fun notify(text: String) =
        (getSystemService(NOTIFICATION_SERVICE) as android.app.NotificationManager).notify(Notifier.SHARING_ID, Notifier.sharing(this, text))

    @Suppress("MissingPermission")
    private fun startUpdates() {
        stopUpdates()
        if (!Sys.anyLocation(this)) return
        val enabled = lm.getProviders(true)
        fun ask(provider: String, everyMs: Long, meters: Float) {
            if (provider in enabled) lm.requestLocationUpdates(provider, everyMs, meters, listener, Looper.getMainLooper())
        }
        if (moving) {
            // No minimum distance: a phone that has stopped still reports every 10 s, so the map learns it stopped.
            ask(LocationManager.GPS_PROVIDER, 10_000, 0f)
        } else if (LocationManager.NETWORK_PROVIDER in enabled) {
            // Still: cell and Wi-Fi positioning costs a fraction of GPS. A 50 m move wakes us, and handle() then
            // switches to GPS. (GPS with a long interval is not cheaper: most chips stay powered between fixes.)
            ask(LocationManager.NETWORK_PROVIDER, 60_000, 50f)
        } else {
            ask(LocationManager.GPS_PROVIDER, 120_000, 50f)
        }
        ask(LocationManager.PASSIVE_PROVIDER, 0, 0f)
        listening = true
        core.locationRunning.value = true
        core.note(if (moving) "Updates: moving (GPS every 10 s)" else "Updates: still (slow cadence)")
    }

    private fun stopUpdates() {
        settle?.cancel()
        if (listening) lm.removeUpdates(listener)
        listening = false
        core.locationRunning.value = false
    }

    private fun handle(l: Location) {
        val now = System.currentTimeMillis()
        val prev = lastSent
        val ts = Instant.ofEpochMilli(l.time)
        if (prev != null && !ts.isAfter(prev.ts)) return                  // older than what we've sent
        if (now - l.time > 10 * 60_000) return                            // stale cached fix

        // Network fixes carry no speed, so fall back to the distance covered since the last fix.
        val before = lastSeen
        val speed = when {
            l.hasSpeed() -> l.speed.toDouble()
            before != null && l.time > before.ts.toEpochMilli() -> {
                val d = FloatArray(1)
                Location.distanceBetween(before.lat, before.lon, l.latitude, l.longitude, d)
                // Network fixes wander by their accuracy radius; only a clearly larger jump counts as movement.
                if (d[0] < maxOf(l.accuracy, 100f)) 0.0 else d[0] / ((l.time - before.ts.toEpochMilli()) / 1000.0)
            }
            else -> null
        }
        val fix = Fix(
            ts, l.latitude, l.longitude,
            if (l.hasAccuracy()) l.accuracy.toDouble() else null, speed, Sys.battery(this),
            if (l.provider == LocationManager.GPS_PROVIDER) "gps" else "significant",
            heading = if (l.hasBearing()) l.bearing.toDouble() else null,
        )
        lastSeen = fix
        core.lastFix.value = fix
        core.lastFixSource.value = l.provider

        // Adapt the cadence to how fast we're moving.
        if ((speed ?: 0.0) > 1.0) {
            lastMovingAt = now
            if (!moving) { moving = true; startUpdates(); watchForStop() }
        } else if (moving && now - lastMovingAt > STILL_AFTER_MS) {
            moving = false; startUpdates()
        }

        // Other apps' navigation can feed the passive listener once a second: one upload per 8 s is plenty.
        if (moving && prev != null && now - prev.ts.toEpochMilli() < 8_000) return

        // While still, don't flood the server with identical fixes.
        if (!moving && prev != null) {
            val d = FloatArray(1)
            Location.distanceBetween(prev.lat, prev.lon, fix.lat, fix.lon, d)
            if (d[0] < 30 && now - prev.ts.toEpochMilli() < 10 * 60_000) return
        }
        lastSent = fix
        core.queue.add(fix)
    }

    /**
     * Backstop for handle(): if callbacks ever stop arriving (GPS lost indoors), GPS would otherwise run until the
     * service dies. This timer drops back to the cheap mode.
     */
    private fun watchForStop() {
        settle?.cancel()
        settle = scope.launch {
            while (moving) {
                delay(60_000)
                if (System.currentTimeMillis() - lastMovingAt > STILL_AFTER_MS) { moving = false; startUpdates() }
            }
        }
    }

    override fun onDestroy() {
        stopUpdates()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val STILL_AFTER_MS = 3 * 60_000L

        /** Start sharing if signed in and the user has granted location. Safe to call repeatedly. */
        fun startIfAllowed(ctx: Context) {
            if (core.creds.value == null || !Sys.anyLocation(ctx)) return
            runCatching { ctx.startForegroundService(Intent(ctx, LocationService::class.java)) }
                .onFailure { core.note("Couldn't start the sharing service: ${it.message}") }
        }
    }
}
