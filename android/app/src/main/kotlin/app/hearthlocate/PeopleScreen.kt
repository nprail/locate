package app.hearthlocate

import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

private data class Invite(val url: String, val expiresAt: Instant)

/** Admin-only household management: invite people (link + QR), change roles, remove members. Mirrors the web People page. */
@Composable
fun PeopleScreen(modifier: Modifier, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val members by core.store.members.collectAsStateWithLifecycle()
    val myId = core.creds.collectAsStateWithLifecycle().value?.userId
    var role by remember { mutableStateOf(Role.MEMBER) }
    var invite by remember { mutableStateOf<Invite?>(null) }
    var removing by remember { mutableStateOf<Member?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun run(block: suspend () -> Unit) {
        busy = true; error = null
        scope.launch {
            runCatching { block() }.onFailure { error = errorText(it) }
            busy = false
        }
    }
    fun body(r: Role) = JSONObject().put("role", r.name.lowercase())

    Column(modifier.statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text("People", fontSize = 28.sp, fontWeight = FontWeight.Bold)
        }

        Text("Invite someone", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Role.entries.forEach { r -> FilterChip(role == r, { role = r }, { Text(r.label) }) }
                }
                if (role == Role.CHILD) Text("Pausing sharing alerts admins.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Button({
                    run {
                        val j = JSONObject(core.call("POST", "/v1/invites", body(role)))
                        invite = Invite(j.getString("url"), Instant.parse(j.getString("expires_at")))
                    }
                }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Create invite link") }
                invite?.let { inv ->
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        QrImage(inv.url, Modifier.size(180.dp))
                        Text(inv.url, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        val date = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).format(inv.expiresAt.atZone(ZoneId.systemDefault()))
                        Text("Single use. Expires $date.", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        OutlinedButton({
                            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, inv.url)
                            ctx.startActivity(Intent.createChooser(send, "Share invite link"))
                        }) { Text("Share link") }
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp) }
            }
        }

        Text("Household", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card {
            Column {
                members.forEach { m ->
                    var menu by remember { mutableStateOf(false) }
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(m.name, m.id, ringColor(m), 36.dp, m.avatarAt)
                        Text(m.name, Modifier.weight(1f).padding(start = 12.dp))
                        if (m.id == myId) {
                            Text(m.role.label, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        } else {
                            TextButton({ menu = true }) { Text("${m.role.label} ▾") }
                            DropdownMenu(menu, { menu = false }) {
                                Role.entries.forEach { r ->
                                    DropdownMenuItem({ Text(r.label + if (r == m.role) " ✓" else "") }, {
                                        menu = false
                                        if (r != m.role) run { core.call("PATCH", "/v1/members/${m.id}", body(r)); core.store.refreshMembers() }
                                    })
                                }
                                DropdownMenuItem({ Text("Remove…", color = MaterialTheme.colorScheme.error) }, { menu = false; removing = m })
                            }
                        }
                    }
                }
            }
        }
    }

    removing?.let { m ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text("Remove ${m.name}?") },
            text = { Text("Their devices, history and events are deleted. This can't be undone.") },
            confirmButton = {
                TextButton({ removing = null; run { core.call("DELETE", "/v1/members/${m.id}"); core.store.refreshMembers() } }) {
                    Text("Remove", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton({ removing = null }) { Text("Cancel") } },
        )
    }
}

/** A QR code for [text], on white so any scanner can read it in dark mode too. ZXing is already a dependency (the invite scanner). */
@Composable
private fun QrImage(text: String, modifier: Modifier) {
    val bitmap = remember(text) {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(com.google.zxing.EncodeHintType.MARGIN to 1))
        val px = IntArray(m.width * m.height) { i -> if (m.get(i % m.width, i / m.width)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
        android.graphics.Bitmap.createBitmap(px, m.width, m.height, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap()
    }
    Image(bitmap, "Invite QR code", modifier.background(Color.White), filterQuality = androidx.compose.ui.graphics.FilterQuality.None)
}
