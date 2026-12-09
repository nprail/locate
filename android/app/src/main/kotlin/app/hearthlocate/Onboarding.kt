package app.hearthlocate

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import java.io.IOException

fun errorText(e: Throwable) = when (e) {
    is ApiError -> e.message ?: "Server error"
    is IOException -> "Couldn't reach the server. Check the address and your connection."
    else -> e.message ?: "Something went wrong"
}

/** Server address → sign in, or join with an invite. */
@Composable
fun OnboardingFlow() {
    val invite by core.pendingInvite.collectAsStateWithLifecycle()
    var server by rememberSaveable { mutableStateOf<String?>(null) }   // set once the address checks out

    // An invite link opened from outside the app carries the server address with it.
    LaunchedEffect(invite) { invite?.server?.let { server = it } }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp)) {
            val s = server
            if (s == null) ServerStep(onChecked = { server = it }) else AuthStep(s, onBack = { server = null })
        }
    }
}

@Composable
private fun ServerStep(onChecked: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Spacer(Modifier.height(48.dp))
    Text("Hearth Locate", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
    Text("Private location sharing for your family, on your own server.", Modifier.padding(top = 8.dp, bottom = 32.dp))
    OutlinedTextField(
        text, { text = it; error = null }, Modifier.fillMaxWidth(), singleLine = true,
        label = { Text("Server address") }, placeholder = { Text("family.example.com") },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
    )
    Text("On the Android emulator, use http://10.0.2.2:8080 for a server on your computer.", Modifier.padding(top = 6.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    error?.let { Text(it, Modifier.padding(top = 12.dp), color = MaterialTheme.colorScheme.error) }
    Button(
        onClick = {
            busy = true; error = null
            scope.launch {
                val server = Api.normalizeServer(text)
                runCatching { core.checkServer(server) }
                    .onSuccess { if (it.optBoolean("needs_setup")) error = "This server hasn't been set up yet. Open it in a web browser to create your household first." else onChecked(server) }
                    .onFailure { error = errorText(it) }
                busy = false
            }
        },
        Modifier.fillMaxWidth().padding(top = 20.dp), enabled = text.isNotBlank() && !busy,
    ) { if (busy) CircularProgressIndicator(Modifier.height(20.dp)) else Text("Continue") }
}

@Composable
private fun AuthStep(server: String, onBack: () -> Unit) {
    val invite by core.pendingInvite.collectAsStateWithLifecycle()
    var joining by rememberSaveable { mutableStateOf(invite != null) }
    var inviteText by rememberSaveable { mutableStateOf(invite?.let { it.server?.let { s -> "$s/join/${it.token}" } ?: it.token } ?: "") }
    var name by rememberSaveable { mutableStateOf("") }
    var username by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    val scan = rememberLauncherForActivityResult(ScanContract()) { r -> r.contents?.let { inviteText = it } }
    val parsed = InviteLink.parse(inviteText)
    val ready = username.isNotBlank() && password.isNotEmpty() && (!joining || (parsed != null && name.isNotBlank()))

    TextButton(onClick = onBack) { Text("Change server") }
    Text(server.substringAfter("://"), fontSize = 28.sp, fontWeight = FontWeight.Bold)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(vertical = 20.dp)) {
        listOf("Sign in", "Join with invite").forEachIndexed { i, label ->
            SegmentedButton(selected = joining == (i == 1), onClick = { joining = i == 1; error = null }, shape = SegmentedButtonDefaults.itemShape(i, 2)) { Text(label) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (joining) {
            OutlinedTextField(inviteText, { inviteText = it }, Modifier.fillMaxWidth(), label = { Text("Invite link or code") }, singleLine = true,
                supportingText = { if (inviteText.isNotBlank() && parsed == null) Text("That doesn't look like an invite") })
            OutlinedButton({
                scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the invite QR code").setBeepEnabled(false).setOrientationLocked(false))
            }, Modifier.fillMaxWidth()) { Text("Scan invite QR code") }
            OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), label = { Text("Your name") }, singleLine = true)
        }
        OutlinedTextField(username, { username = it.trim() }, Modifier.fillMaxWidth(), label = { Text("Username") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
        OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(), label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
    }
    error?.let { Text(it, Modifier.padding(top = 12.dp), color = MaterialTheme.colorScheme.error) }
    Button(
        onClick = {
            busy = true; error = null
            scope.launch {
                runCatching {
                    if (joining) core.join(parsed!!.server ?: server, parsed.token, name.trim(), username, password)
                    else core.signIn(server, username, password)
                }.onSuccess { core.pendingInvite.value = null }.onFailure { error = errorText(it) }
                busy = false
            }
        },
        Modifier.fillMaxWidth().padding(top = 20.dp), enabled = ready && !busy,
    ) { if (busy) CircularProgressIndicator(Modifier.height(20.dp)) else Text(if (joining) "Join" else "Sign in") }
}
