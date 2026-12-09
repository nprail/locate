package app.hearthlocate

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager

/** Reads of phone state that decide whether location sharing can work. Used by onboarding and Diagnostics. */
object Sys {
    private fun has(ctx: Context, p: String) = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    fun preciseLocation(ctx: Context) = has(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
    fun anyLocation(ctx: Context) = preciseLocation(ctx) || has(ctx, Manifest.permission.ACCESS_COARSE_LOCATION)
    fun backgroundLocation(ctx: Context) =
        anyLocation(ctx) && (Build.VERSION.SDK_INT < 29 || has(ctx, Manifest.permission.ACCESS_BACKGROUND_LOCATION))

    fun notifications(ctx: Context) =
        (Build.VERSION.SDK_INT < 33 || has(ctx, Manifest.permission.POST_NOTIFICATIONS)) &&
            (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).areNotificationsEnabled()

    /** The value the server stores in `location_permission`; null until the user has been asked. */
    fun locationName(ctx: Context): String? = when {
        backgroundLocation(ctx) -> "always"
        anyLocation(ctx) -> "while_in_use"
        ctx.getSharedPreferences("hearth", Context.MODE_PRIVATE).getBoolean("onboarded", false) -> "denied"
        else -> null
    }

    fun locationServicesOn(ctx: Context) = (ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isLocationEnabled

    fun batterySaver(ctx: Context) = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode
    fun batteryUnrestricted(ctx: Context) =
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)

    /** Battery level 0..1, or null if unknown. */
    fun battery(ctx: Context): Double? {
        val i = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
        val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        return if (level < 0 || scale <= 0) null else level.toDouble() / scale
    }
}
