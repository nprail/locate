package app.circlepin

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.maplibre.android.geometry.LatLng

@Composable
fun MapScreen(modifier: Modifier = Modifier) {
    val members by core.store.members.collectAsStateWithLifecycle()
    val places by core.store.places.collectAsStateWithLifecycle()
    val units = rememberUnits()
    var selectedId by remember { mutableStateOf<String?>(null) }
    var trail by remember { mutableStateOf<List<LatLng>>(emptyList()) }
    var flyTo by remember { mutableStateOf<FlyTo?>(null) }
    var tripsFor by remember { mutableStateOf<String?>(null) }
    val selected = members.firstOrNull { it.id == selectedId }
    // Drive time from you; refreshed whenever either of you moves.
    val me = members.firstOrNull { it.id == core.me?.id }
    var eta by remember { mutableStateOf<Eta?>(null) }
    LaunchedEffect(selectedId, selected?.location?.at, me?.location?.at) {
        eta = null
        if (selected == null || me == null || selected.id == me.id || selected.location == null || me.location == null) return@LaunchedEffect
        eta = runCatching { parseEta(JSONObject(core.call("GET", "/v1/members/${selected.id}/eta"))) }.getOrNull()
    }

    fun select(m: Member) {
        selectedId = m.id; trail = emptyList()
        m.location?.let { flyTo = FlyTo(it.lat, it.lon, nonce = (flyTo?.nonce ?: 0) + 1) }
    }

    Box(modifier.fillMaxSize()) {
        CirclePinMap(
            Modifier.fillMaxSize(), members = members, places = places, trail = trail,
            trailColor = memberColor(selectedId ?: "").toArgb(), flyTo = flyTo, fitToMembers = true, onMemberTap = ::select,
        )

        SharingBanner(Modifier.align(Alignment.TopCenter).padding(top = 48.dp))

        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = 12.dp)) {
            if (selected != null) {
                Detail(selected, places, trail, eta, onTrail = { show ->
                    trail = emptyList()
                    if (show) selectedId?.let { id -> trailFor(id) { trail = it } }
                }, onTrips = { tripsFor = selected.id }, onClose = { selectedId = null; trail = emptyList() })
            }
            LazyRow(contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(members, key = { it.id }) { m ->
                    val s = statusOf(m, places, units)
                    androidx.compose.material3.Surface(
                        Modifier.width(250.dp).clickable { select(m) },
                        shape = androidx.compose.foundation.shape.RoundedCornerShape(20.dp),
                        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.95f), shadowElevation = 3.dp,
                    ) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Avatar(m.name, m.id, ringColor(m), avatarAt = m.avatarAt)
                            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                Text(m.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                Text(s.text, color = s.color, fontSize = 13.sp, maxLines = 1)
                            }
                            m.location?.battery?.let { Text("${(it * 100).toInt()}%", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                    }
                }
            }
        }

        // Trips cover the map; the map underneath keeps its camera.
        tripsFor?.let { id -> androidx.compose.material3.Surface(Modifier.fillMaxSize()) { TripsScreen(Modifier, id) { tripsFor = null } } }
    }
}

/** Last 24 hours of positions for one member (the API's default window). */
private fun trailFor(id: String, set: (List<LatLng>) -> Unit) {
    core.scope.launch {
        runCatching {
            val fixes = JSONArray(core.call("GET", "/v1/members/$id/history")).map(::parseFix)
            set(fixes.map { LatLng(it.lat, it.lon) })
        }
    }
}

@Composable
private fun Detail(m: Member, places: List<Place>, trail: List<LatLng>, eta: Eta?, onTrail: (Boolean) -> Unit, onTrips: () -> Unit, onClose: () -> Unit) {
    val units = rememberUnits()
    val s = statusOf(m, places, units)
    Card(Modifier.padding(horizontal = 12.dp).padding(bottom = 8.dp)) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(m.name, m.id, ringColor(m), 52.dp, m.avatarAt)
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text(m.name, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text(s.text, color = s.color, fontSize = 14.sp)
                }
                androidx.compose.material3.TextButton(onTrips) { Text("Trips") }
                androidx.compose.material3.TextButton(onClose) { Text("Close") }
            }
            eta?.let {
                Text(
                    "${if (it.estimate) "~" else ""}${durationText(java.time.Duration.ofMinutes(it.minutes.toLong()))} drive  ·  ${units.distance(it.distanceM)}",
                    Modifier.padding(top = 8.dp), fontSize = 14.sp, fontWeight = FontWeight.Medium,
                )
            }
            m.location?.let {
                Text(
                    listOfNotNull(it.accuracy?.let { a -> "±${units.length(a)}" }, it.battery?.let { b -> "Battery ${(b * 100).toInt()}%" }, "Updated ${ago(it.at)}").joinToString("  ·  "),
                    Modifier.padding(top = 8.dp), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Show last 24 hours", Modifier.weight(1f))
                    Switch(trail.isNotEmpty(), onTrail)
                }
            }
        }
    }
}
