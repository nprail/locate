package app.hearthlocate

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.math.log2
import kotlin.math.max

private const val PAGE = 30
private val dayFormat = DateTimeFormatter.ofPattern("EEEE, MMM d")
private val timeFormat = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
private val dateTimeFormat = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
private fun java.time.Instant.local() = atZone(ZoneId.systemDefault())

/** One person's trips, newest first, a page at a time. Tap one for its path and stats. */
@Composable
fun TripsScreen(modifier: Modifier, memberId: String, onBack: () -> Unit) {
    val members by core.store.members.collectAsStateWithLifecycle()
    val member = members.firstOrNull { it.id == memberId }
    var trips by remember { mutableStateOf<List<Trip>>(emptyList()) }
    var more by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<Trip?>(null) }
    BackHandler { if (open != null) open = null else onBack() }

    suspend fun load(reset: Boolean) {
        runCatching {
            val before = if (reset) "" else trips.lastOrNull()?.let { "&before=${it.startedAt}" } ?: ""
            val page = JSONArray(core.call("GET", "/v1/trips?user_id=$memberId&limit=$PAGE$before")).map(::parseTrip)
            trips = if (reset) page else trips + page
            more = page.size == PAGE
            error = null
        }.onFailure { error = errorText(it) }
        loading = false
    }
    // Refresh when a trip starts or ends (the member's `tripSince` flips).
    LaunchedEffect(member?.tripSince) { load(reset = true) }
    val scope = rememberCoroutineScope()

    open?.let { TripDetailScreen(modifier, it) { open = null }; return }

    Column(modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text(member?.let { "${it.name}'s trips" } ?: "Trips", fontSize = 28.sp, fontWeight = FontWeight.Bold)
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 13.sp) }
        if (!loading && trips.isEmpty() && error == null)
            Text("No trips yet. They appear after someone drives, rides or walks somewhere.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val days = trips.groupBy { it.startedAt.local().toLocalDate() }
            days.forEach { (day, list) ->
                item(key = "day-$day") {
                    Text(dayFormat.format(day), Modifier.padding(top = 12.dp), fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                items(list, key = { it.id }) { t -> TripRow(t) { open = t } }
            }
            if (more) item(key = "more") {
                TextButton({ scope.launch { load(reset = false) } }, Modifier.fillMaxWidth()) { Text("Load more") }
            }
        }
    }
}

@Composable
private fun TripRow(t: Trip, onClick: () -> Unit) {
    val units = rememberUnits()
    Card(Modifier.clickable(onClick = onClick)) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(t.title, fontWeight = FontWeight.Medium)
                val time = timeFormat.format(t.startedAt.local())
                Text(
                    "${t.mode?.label ?: "In progress"} · $time" + if (t.active) "" else " · ${durationText(t.duration)}",
                    fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(units.distance(t.distanceM), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** A trip's path on the map, with its stats below. */
@Composable
private fun TripDetailScreen(modifier: Modifier, trip: Trip, onBack: () -> Unit) {
    val units = rememberUnits()
    var path by remember { mutableStateOf<List<LatLng>>(emptyList()) }
    LaunchedEffect(trip.id) {
        runCatching { path = parseTripPath(JSONObject(core.call("GET", "/v1/trips/${trip.id}"))).map { (lat, lon) -> LatLng(lat, lon) } }
    }
    val fly = remember(path) { fitTo(path) }

    Column(modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text(trip.title, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        Card {
            HearthMap(Modifier.fillMaxWidth().height(280.dp), trail = path, trailColor = HearthColor.toArgb(), flyTo = fly)
        }
        Card {
            Column {
                Row2("Type", trip.mode?.label ?: "In progress")
                Row2("Distance", units.distance(trip.distanceM))
                Row2("Time", durationText(trip.duration))
                Row2("Average speed", units.speed(trip.averageSpeed))
                Row2("Top speed", units.speed(trip.maxSpeed))
            }
        }
        Card {
            Column {
                Row2("From", trip.startPlace ?: "Away")
                Row2("To", if (trip.active) "On the way" else trip.endPlace ?: "Away")
                Row2("Started", dateTimeFormat.format(trip.startedAt.local()))
                trip.endedAt?.let { Row2("Ended", dateTimeFormat.format(it.local())) }
            }
        }
    }
}

/** Camera that frames a path: its centre, zoomed so the larger side fits the map. */
private fun fitTo(path: List<LatLng>): FlyTo? {
    if (path.size < 2) return null
    val latSpan = path.maxOf { it.latitude } - path.minOf { it.latitude }
    val lonSpan = path.maxOf { it.longitude } - path.minOf { it.longitude }
    val zoom = (log2(360.0 / max(max(latSpan, lonSpan), 1e-4)) - 1.8).coerceIn(8.0, 17.0)
    return FlyTo((path.maxOf { it.latitude } + path.minOf { it.latitude }) / 2, (path.maxOf { it.longitude } + path.minOf { it.longitude }) / 2, zoom, nonce = path.size)
}
