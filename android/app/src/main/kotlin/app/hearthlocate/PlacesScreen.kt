package app.hearthlocate

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.maplibre.android.geometry.LatLng

/** A place being created (id == null) or edited. */
private data class PlaceDraft(val id: String? = null, val name: String = "", val lat: Double? = null, val lon: Double? = null, val radiusM: Int = 150)

/** Everyone can see the household's places. Admins can add, move, resize and delete them. */
@Composable
fun PlacesScreen(modifier: Modifier, onBack: () -> Unit) {
    val places by core.store.places.collectAsStateWithLifecycle()
    val members by core.store.members.collectAsStateWithLifecycle()
    val creds by core.creds.collectAsStateWithLifecycle()
    val isAdmin = members.firstOrNull { it.id == creds?.userId }?.role == Role.ADMIN
    val units = rememberUnits()
    var editing by remember { mutableStateOf<PlaceDraft?>(null) }

    BackHandler { if (editing != null) editing = null else onBack() }
    editing?.let { PlaceEditor(modifier, it, onDone = { editing = null }); return }

    Column(modifier.statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text("Places", Modifier.weight(1f), fontSize = 28.sp, fontWeight = FontWeight.Bold)
            if (isAdmin) Button({ editing = PlaceDraft() }) { Text("Add place") }
        }
        if (places.isEmpty()) {
            Text(if (isAdmin) "Add Home, School and other places to get arrive and leave alerts." else "No places yet. An admin can add them.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        for (p in places) {
            Card(if (isAdmin) Modifier.clickable { editing = PlaceDraft(p.id, p.name, p.lat, p.lon, p.radiusM) } else Modifier) {
                Row2(p.name, units.length(p.radiusM.toDouble()) + if (isAdmin) "  ›" else "")
            }
        }
        if (!isAdmin) Text("Only admins can add or edit places.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun PlaceEditor(modifier: Modifier, initial: PlaceDraft, onDone: () -> Unit) {
    val places by core.store.places.collectAsStateWithLifecycle()
    val units = rememberUnits()
    var d by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    var flyTo by remember { mutableStateOf<FlyTo?>(null) }
    val scope = rememberCoroutineScope()
    val start = remember { if (initial.lat != null) LatLng(initial.lat, initial.lon!!) else core.lastFix.value?.let { LatLng(it.lat, it.lon) } }
    val ready = d.lat != null && d.name.isNotBlank()

    fun send(block: suspend () -> Unit) {
        busy = true; error = null
        scope.launch {
            runCatching { block(); core.store.refreshPlaces() }.onSuccess { onDone() }.onFailure { error = errorText(it) }
            busy = false
        }
    }

    Column(modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onDone) { Text("Cancel") }
            Text(if (initial.id == null) "New place" else "Edit place", Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
            Button({
                send {
                    val body = JSONObject().put("name", d.name.trim()).put("lat", d.lat).put("lon", d.lon).put("radius_m", d.radiusM)
                    core.call(if (d.id == null) "POST" else "PATCH", "/v1/places" + (d.id?.let { "/$it" } ?: ""), body)
                }
            }, enabled = ready && !busy) { Text("Save") }
        }
        HearthMap(
            Modifier.weight(1f).fillMaxWidth(),
            places = places.filter { it.id != d.id },
            draft = d.lat?.let { Draft(it, d.lon!!, d.radiusM) },
            start = start, flyTo = flyTo,
            onMapTap = { lat, lon -> d = d.copy(lat = lat, lon = lon) },
        )
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(d.name, { d = d.copy(name = it) }, Modifier.fillMaxWidth(), label = { Text("Name (Home, School, Church…)") }, singleLine = true)
            Text("Radius: ${units.length(d.radiusM.toDouble())}")
            Slider(units.radiusFromMeters(d.radiusM), { d = d.copy(radiusM = units.radiusToMeters((it / units.radiusStep).toInt() * units.radiusStep.toFloat())) }, valueRange = units.radiusRange)
            Text(if (d.lat == null) "Tap the map to place it." else "Tap the map to move it.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedButton({
                val f = core.lastFix.value
                if (f == null) error = "No location fix yet."
                else { error = null; d = d.copy(lat = f.lat, lon = f.lon); flyTo = FlyTo(f.lat, f.lon, nonce = (flyTo?.nonce ?: 0) + 1) }
            }, Modifier.fillMaxWidth()) { Text("Use my current location") }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp) }
            if (initial.id != null) TextButton({ confirmDelete = true }, Modifier.fillMaxWidth()) { Text("Delete place", color = MaterialTheme.colorScheme.error) }
        }
    }

    if (confirmDelete) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("Delete \"${d.name}\"?") },
        text = { Text("Arrive and leave alerts for this place will stop.") },
        confirmButton = { TextButton({ confirmDelete = false; send { core.call("DELETE", "/v1/places/${initial.id}") } }) { Text("Delete", color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton({ confirmDelete = false }) { Text("Cancel") } },
    )
}
