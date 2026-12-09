package app.hearthlocate

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

fun openAppSettings(ctx: android.content.Context) =
    ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

fun openBatterySettings(ctx: android.content.Context) =
    ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

/** Location → "all the time" → notifications → battery. Each step shows whether it's done. */
@Composable
fun PermissionsScreen(onDone: () -> Unit) {
    val ctx = LocalContext.current
    val tick = resumeTick()   // re-read permission state when coming back from system settings
    val precise = tick >= 0 && Sys.anyLocation(ctx)
    val always = tick >= 0 && Sys.backgroundLocation(ctx)
    val notifs = tick >= 0 && Sys.notifications(ctx)
    val battery = tick >= 0 && Sys.batteryUnrestricted(ctx)

    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { core.reportPermission(); LocationService.startIfAllowed(ctx) }
    val askAlways = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { core.reportPermission() }
    val askNotifs = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp)) {
            Text("Set up sharing", fontSize = 32.sp, fontWeight = FontWeight.Bold)
            Text(
                "To keep your family up to date, Hearth Locate needs your location even when the app is closed. " +
                    "Your location goes only to your own server, and you can pause sharing at any time.",
                Modifier.padding(vertical = 16.dp),
            )
            Step("1. Location", "Allow while using the app first.", precise, "Allow location") {
                askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
            Step("2. All the time", "Choose “Allow all the time” so sharing keeps working when the app is closed. " +
                "Android will open a settings page for this.", always, "Allow all the time", enabled = precise) {
                if (Build.VERSION.SDK_INT >= 29) askAlways.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION) else openAppSettings(ctx)
            }
            Step("3. Notifications", "Get a heads-up when someone arrives or leaves a place. Also required for the sharing indicator.", notifs, "Allow notifications") {
                if (Build.VERSION.SDK_INT >= 33) askNotifs.launch(Manifest.permission.POST_NOTIFICATIONS) else openAppSettings(ctx)
            }
            Step("4. Battery (recommended)", "Some phones stop background apps to save power. Set Hearth Locate to “Unrestricted” so sharing isn't killed.",
                battery, "Open battery settings") { openBatterySettings(ctx) }
            Button(onDone, Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(if (always) "Done" else "Not now") }
            TextButton({ openAppSettings(ctx) }, Modifier.fillMaxWidth()) { Text("Open app settings") }
        }
    }
}

@Composable
private fun Step(title: String, body: String, done: Boolean, action: String, enabled: Boolean = true, onClick: () -> Unit) {
    Text(title, Modifier.padding(top = 12.dp, bottom = 6.dp), fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Card {
        Column(Modifier.padding(16.dp)) {
            Text(body, fontSize = 14.sp)
            if (done) Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.CheckCircle, null, tint = Green); Text("  Done", color = Green, fontWeight = FontWeight.Medium)
            } else OutlinedButton(onClick, Modifier.padding(top = 10.dp), enabled = enabled) { Text(action) }
        }
    }
}
