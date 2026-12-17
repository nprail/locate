package app.circlepin

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Place
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handle(intent)
        setContent { CirclePinTheme { Root() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    // An invite link tapped anywhere on the phone opens the join form.
    private fun handle(i: Intent?) {
        i?.data?.toString()?.let(InviteLink::parse)?.let { core.pendingInvite.value = it }
    }

    override fun onStart() { super.onStart(); core.visible = true }
    override fun onStop() { core.visible = false; super.onStop() }
}

@Composable
fun Root() {
    val creds by core.creds.collectAsStateWithLifecycle()
    val onboarded by core.onboarded.collectAsStateWithLifecycle()
    when {
        creds == null -> OnboardingFlow()
        !onboarded -> PermissionsScreen(onDone = core::finishOnboarding)
        else -> MainTabs()
    }
}

@Composable
fun MainTabs() {
    val ctx = LocalContext.current
    var tab by rememberSaveable { mutableIntStateOf(0) }
    // Coming back from system settings: re-report permission and make sure sharing is running.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { core.reportPermission(); LocationService.startIfAllowed(ctx) }

    UpdatePrompt()

    Scaffold(bottomBar = {
        NavigationBar {
            listOf("Map" to Icons.Default.Place, "Activity" to Icons.Default.Notifications, "Me" to Icons.Default.Person)
                .forEachIndexed { i, (label, icon) ->
                    NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Icon(icon, label) }, label = { Text(label) })
                }
        }
    }) { pad ->
        val m = Modifier.padding(pad)
        when (tab) {
            0 -> MapScreen(m)
            1 -> ActivityScreen(m)
            else -> MeScreen(m)
        }
    }
}

/** Beta channel: checks once per launch and offers the install. "Later" hides it until a newer beta arrives. See Updater.kt. */
@Composable
private fun UpdatePrompt() {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    if (!Updater.enabled(ctx)) return
    val state by Updater.state.collectAsStateWithLifecycle()
    // Compose keeps this across tab changes but a new launch starts a fresh check.
    var checked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!checked) { checked = true; Updater.check(ctx) } }

    val release = (state as? UpdateState.Available)?.release ?: return
    var hidden by remember(release.versionCode) { mutableStateOf(Updater.dismissedCode(ctx) >= release.versionCode) }
    if (hidden) return
    val close = { Updater.dismiss(ctx, release); hidden = true }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("New beta available") },
        text = { Text(buildString { append(release.versionName); if (release.notes.isNotBlank()) append("\n\n").append(release.notes) }) },
        confirmButton = { TextButton({ close(); scope.launch { Updater.install(ctx, release) } }) { Text("Install") } },
        dismissButton = { TextButton(close) { Text("Later") } },
    )
}
