package app.hearthlocate

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Resume sharing after a reboot or an app update. (HearthApp.onCreate has already run `core.start()`.) */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = core.start()
}
