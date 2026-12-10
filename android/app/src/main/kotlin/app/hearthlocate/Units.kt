package app.hearthlocate

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Locale

/**
 * The household's unit system. Positions, speeds and radii are metres and m/s everywhere; this only says how they
 * are shown: km, m and km/h, or mi, ft and mph. The server stores it and every client follows it.
 */
enum class Units {
    METRIC, IMPERIAL;

    private val imperial get() = this == IMPERIAL

    /** A trip or track length: "850 m" / "5.4 km", or "2,800 ft" / "3.4 mi". */
    fun distance(meters: Double): String = when {
        imperial && meters < MILE * 0.2 -> "${Math.round(meters / FOOT)} ft"
        imperial -> "%.1f mi".format(Locale.getDefault(), meters / MILE)
        meters < 1000 -> "${Math.round(meters)} m"
        else -> "%.1f km".format(Locale.getDefault(), meters / 1000)
    }

    /** A short length such as a place radius or GPS accuracy: "150 m" / "492 ft". */
    fun length(meters: Double): String = if (imperial) "${Math.round(meters / FOOT)} ft" else "${Math.round(meters)} m"

    /** "54 km/h" / "34 mph", from metres per second. */
    fun speed(mps: Double): String = if (imperial) "${Math.round(mps * 2.236936)} mph" else "${Math.round(mps * 3.6)} km/h"

    // The place-radius slider reads in metres or feet; these convert to and from the metres the server stores.
    val radiusRange get() = if (imperial) 100f..3300f else 25f..1000f
    val radiusStep get() = if (imperial) 100 else 25
    fun radiusToMeters(shown: Float): Int = if (imperial) Math.round(shown * FOOT).toInt() else shown.toInt()
    fun radiusFromMeters(meters: Int): Float = if (imperial) Math.round(meters / FOOT).toFloat() else meters.toFloat()

    companion object {
        private const val FOOT = 0.3048
        private const val MILE = 1609.344

        /** From the server's `units` field. Servers older than the setting don't send it; they are metric. */
        fun parse(s: String?) = if (s == "imperial") IMPERIAL else METRIC
    }
}

/** The household's unit system, kept current as settings change. */
@Composable
fun rememberUnits(): Units {
    val settings by core.store.settings.collectAsStateWithLifecycle()
    return settings?.units ?: Units.METRIC
}
