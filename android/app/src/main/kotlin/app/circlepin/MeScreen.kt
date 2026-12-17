package app.circlepin

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

@Composable
fun MeScreen(modifier: Modifier = Modifier) {
    var screen by rememberSaveable { mutableStateOf("") } // "", "diagnostics", "places" or "people"
    androidx.activity.compose.BackHandler(enabled = screen.isNotEmpty()) { screen = "" }
    if (screen == "diagnostics") { DiagnosticsScreen(modifier, onBack = { screen = "" }); return }
    if (screen == "places") { PlacesScreen(modifier, onBack = { screen = "" }); return }
    if (screen == "people") { PeopleScreen(modifier, onBack = { screen = "" }); return }

    val members by core.store.members.collectAsStateWithLifecycle()
    val connected by core.store.connected.collectAsStateWithLifecycle()
    val creds by core.creds.collectAsStateWithLifecycle()
    val settings by core.store.settings.collectAsStateWithLifecycle()
    val me = members.firstOrNull { it.id == creds?.userId }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }

    Column(modifier.statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Me", fontSize = 32.sp, fontWeight = FontWeight.Bold)
        Card {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(me?.name ?: "?", me?.id ?: "", me?.let(::ringColor), 56.dp, me?.avatarAt)
                Column(Modifier.padding(start = 14.dp)) {
                    Text(me?.name ?: "…", fontWeight = FontWeight.Bold, fontSize = 20.sp)
                    Text("${settings?.name ?: "Household"} · ${me?.role?.label ?: ""}", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }

        val ctx = LocalContext.current
        val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) { error = null; scope.launch { runCatching { Avatars.set(ctx, uri) }.onFailure { error = it.message } } }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton({ picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) {
                Text(if (me?.avatarAt == null) "Add photo" else "Change photo")
            }
            if (me?.avatarAt != null) TextButton({ error = null; scope.launch { runCatching { Avatars.remove() }.onFailure { error = it.message } } }) { Text("Remove") }
        }

        Text("Location sharing", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column(Modifier.padding(16.dp)) {
                SharingBanner()
                Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Pause sharing", Modifier.weight(1f), fontSize = 16.sp)
                    Switch(me?.isPaused == true, { p -> error = null; scope.launch { runCatching { core.setPaused(p) }.onFailure { error = it.message } } }, enabled = me != null)
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp) }
            }
        }
        Text("While paused, nothing is uploaded and everyone can see that you've paused.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

        Card(Modifier.clickable { screen = "places" }) { Row2("Places", "›") }
        if (me?.role == Role.ADMIN) Card(Modifier.clickable { screen = "people" }) { Row2("People", "›") }
        Card(Modifier.clickable { screen = "diagnostics" }) { Row2("Diagnostics", "›") }

        Text("Server", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column {
                Row2("Address", creds?.server.orEmpty())
                Row2("Live updates", if (connected) "Connected" else "Connecting…", if (connected) Green else Orange)
            }
        }

        if (Updater.enabled(ctx)) UpdateCard()

        OutlinedButton({ core.signOut() }, Modifier.fillMaxWidth()) { Text("Sign out", color = MaterialTheme.colorScheme.error) }
        Text("Admins manage places and people from the Me tab. Other household settings are in the web app.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Beta channel: checks the rolling GitHub "beta" release for a newer build and installs it. See Updater.kt. */
@Composable
private fun UpdateCard() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val state by Updater.state.collectAsStateWithLifecycle()
    androidx.compose.runtime.LaunchedEffect(Unit) { Updater.check(ctx) }
    Text("App updates (beta)", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Card {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Installed: ${BuildConfig.VERSION_NAME}", fontSize = 16.sp)
            when (val s = state) {
                UpdateState.Checking -> Text("Checking…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                UpdateState.Downloading -> Text("Downloading…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                UpdateState.UpToDate -> Text("You're on the latest beta.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                is UpdateState.Failed -> Text(s.message, color = MaterialTheme.colorScheme.error, fontSize = 13.sp)
                is UpdateState.Available -> {
                    Text("New beta: ${s.release.versionName}", fontWeight = FontWeight.SemiBold)
                    if (s.release.notes.isNotBlank()) Text(s.release.notes, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedButton({ scope.launch { Updater.install(ctx, s.release) } }) { Text("Download and install") }
                }
                UpdateState.Idle -> {}
            }
            TextButton({ scope.launch { Updater.check(ctx) } }) { Text("Check for updates") }
        }
    }
}

/** "Why am I not updating?" Everything that can stop Android from sharing, with a fix where one exists. */
@Composable
fun DiagnosticsScreen(modifier: Modifier, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val tick = resumeTick()
    val running by core.locationRunning.collectAsStateWithLifecycle()
    val fix by core.lastFix.collectAsStateWithLifecycle()
    val units = rememberUnits()
    val source by core.lastFixSource.collectAsStateWithLifecycle()
    val queued by core.queue.size.collectAsStateWithLifecycle()
    val lastUpload by core.queue.lastUpload.collectAsStateWithLifecycle()
    val lastError by core.queue.lastError.collectAsStateWithLifecycle()
    val connected by core.store.connected.collectAsStateWithLifecycle()
    val log by core.log.collectAsStateWithLifecycle()
    val members by core.store.members.collectAsStateWithLifecycle()
    val paused = members.firstOrNull { it.id == core.creds.value?.userId }?.isPaused == true

    fun ok(b: Boolean) = if (b) Green else Orange
    Column(modifier.statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text("Diagnostics", fontSize = 28.sp, fontWeight = FontWeight.Bold)
        }
        Text("Location", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column {
                val always = tick >= 0 && Sys.backgroundLocation(ctx)
                Row2("Permission", when { always -> "All the time"; Sys.anyLocation(ctx) -> "Only while using"; else -> "Denied" }, ok(always),
                    hint = if (!always) "Choose “Allow all the time” in app settings." else null)
                Row2("Precise location", if (Sys.preciseLocation(ctx)) "On" else "Approximate", ok(Sys.preciseLocation(ctx)))
                Row2("Phone location", if (Sys.locationServicesOn(ctx)) "On" else "Off", ok(Sys.locationServicesOn(ctx)))
                Row2("Location updates", if (running) "Running" else "Stopped", ok(running || paused), hint = if (paused) "Sharing is paused." else null)
                Row2("Last fix", fix?.let { ago(it.ts) } ?: "None yet", Color.Unspecified, hint = source?.let { "via $it" })
                Row2("Accuracy", fix?.accuracy?.let { "±${units.length(it)}" } ?: "–")
                TextButton({ openAppSettings(ctx) }) { Text("Open app settings") }
            }
        }
        Text("Phone", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column {
                Row2("Battery saver", if (Sys.batterySaver(ctx)) "On" else "Off", ok(!Sys.batterySaver(ctx)), hint = if (Sys.batterySaver(ctx)) "Battery saver can pause background location." else null)
                Row2("Battery optimization", if (Sys.batteryUnrestricted(ctx)) "Unrestricted" else "Optimized", ok(Sys.batteryUnrestricted(ctx)),
                    hint = if (!Sys.batteryUnrestricted(ctx)) "Optimized apps may be stopped in the background." else null)
                Row2("Notifications", if (Sys.notifications(ctx)) "Allowed" else "Blocked", ok(Sys.notifications(ctx)),
                    hint = if (!Sys.notifications(ctx)) "Needed for alerts and the sharing indicator." else null)
                TextButton({ openBatterySettings(ctx) }) { Text("Open battery settings") }
                Text("Some makers (Samsung, Xiaomi, OnePlus, Huawei…) add extra background limits. See dontkillmyapp.com for your phone.",
                    Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Text("Upload", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column {
                Row2("Live connection", if (connected) "Connected" else "Disconnected", ok(connected))
                Row2("Waiting to upload", "$queued fix${if (queued == 1) "" else "es"}", ok(queued == 0))
                Row2("Last upload", lastUpload?.let { ago(it) } ?: "None yet")
                lastError?.let { Row2("Last error", it, Orange) }
            }
        }
        Text("Recent", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column(Modifier.padding(16.dp)) {
                if (log.isEmpty()) Text("Nothing yet", color = MaterialTheme.colorScheme.onSurfaceVariant)
                log.forEach { Text(it, fontSize = 12.sp, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace) }
            }
        }
    }
}
