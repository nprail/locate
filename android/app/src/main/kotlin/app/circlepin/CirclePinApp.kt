package app.circlepin

import android.app.Application
import org.maplibre.android.MapLibre

class CirclePinApp : Application() {
    override fun onCreate() {
        super.onCreate()
        core = Core(this)
        Notifier.createChannels(this)
        Push.init(this)
        MapLibre.getInstance(this)
        core.start()
    }

    companion object { lateinit var core: Core }
}

val core get() = CirclePinApp.core
