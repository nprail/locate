package app.hearthlocate

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.time.Duration
import java.time.Instant

/**
 * Notifications. Alerts come from the live WebSocket while the process is alive and from FCM ([Push]) when it
 * isn't. Both use the event id as the notification id, so an event seen both ways shows once.
 */
object Notifier {
    private const val EVENTS = "events"
    const val SHARING = "sharing"
    const val SHARING_ID = 1

    fun createChannels(ctx: Context) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(EVENTS, "Family alerts", NotificationManager.IMPORTANCE_DEFAULT)
            .apply { description = "Arrivals, departures and sharing changes" })
        nm.createNotificationChannel(NotificationChannel(SHARING, "Location sharing", NotificationManager.IMPORTANCE_LOW)
            .apply { description = "Shown while this phone shares its location" })
    }

    private fun openApp(ctx: Context) =
        PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    fun sharing(ctx: Context, text: String) = NotificationCompat.Builder(ctx, SHARING)
        .setSmallIcon(R.drawable.ic_stat).setContentTitle("Hearth Locate").setContentText(text)
        .setOngoing(true).setSilent(true).setContentIntent(openApp(ctx)).build()

    /** Plain alert from the relay's generic text, for when the real event can't be fetched. */
    fun generic(ctx: Context, eventId: String, title: String, body: String) {
        if (!Sys.notifications(ctx)) return
        val n = NotificationCompat.Builder(ctx, EVENTS).setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title).setContentText(body).setAutoCancel(true).setContentIntent(openApp(ctx)).build()
        NotificationManagerCompat.from(ctx).notify(eventId.hashCode(), n)
    }

    /** Mirrors the server's push audiences: others get arrive/leave/stale/permission; admins get a child's pause. */
    fun maybeNotify(core: Core, e: EventItem) {
        val ctx = core.ctx
        val me = core.me ?: return
        if (e.userId == me.id || core.visible || !Sys.notifications(ctx)) return
        if (Duration.between(e.ts, Instant.now()) > Duration.ofMinutes(15)) return   // replayed backlog
        val who = core.store.members.value.firstOrNull { it.id == e.userId }
        when (e.type) {
            "resumed" -> return
            "paused" -> if (!(me.role == Role.ADMIN && who?.role == Role.CHILD)) return
        }
        val n = NotificationCompat.Builder(ctx, EVENTS)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(describe(e, who?.name ?: "Someone"))
            .setWhen(e.ts.toEpochMilli()).setAutoCancel(true).setContentIntent(openApp(ctx)).build()
        NotificationManagerCompat.from(ctx).notify(e.id.hashCode(), n)
    }
}
