package app.hearthlocate

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.Duration
import java.time.Instant

val HearthColor = Color(0xFFB45309)
val Green = Color(0xFF34C759)
val Orange = Color(0xFFFF9500)
val Gray = Color(0xFF8E8E93)

@Composable
fun HearthTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (isSystemInDarkTheme()) darkColorScheme(primary = Color(0xFFF59E0B)) else lightColorScheme(primary = HearthColor),
        content = content,
    )
}

/** Changes every time the app comes back to the foreground, so permission-dependent UI re-reads system state. */
@Composable
fun resumeTick(): Int {
    var t by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { t++ }
    return t
}

// --- people ----------------------------------------------------------------------------------

private val palette = listOf(0xFF1D4ED8, 0xFFB45309, 0xFFBE123C, 0xFF047857, 0xFF6D28D9, 0xFF0E7490)
fun memberColor(id: String) = Color(palette[(id.hashCode() and 0x7fffffff) % palette.size])
fun initials(name: String) = name.split(" ").filter { it.isNotEmpty() }.take(2).joinToString("") { it.first().uppercase() }

fun ringColor(m: Member) = when {
    m.isPaused || m.stale -> Orange
    m.location == null -> Gray
    else -> Green
}

fun ago(t: Instant): String {
    val s = Duration.between(t, Instant.now()).seconds.coerceAtLeast(0)
    return when {
        s < 60 -> "just now"
        s < 3600 -> "${s / 60} min. ago"
        s < 86400 -> "${s / 3600} hr. ago"
        else -> "${s / 86400} d. ago"
    }
}

data class Status(val text: String, val color: Color)

fun statusOf(m: Member, places: List<Place>, units: Units): Status {
    if (m.isPaused) return Status("Paused", Orange)
    val loc = m.location ?: return Status("No location yet", Gray)
    val place = m.placeIds.firstNotNullOfOrNull { id -> places.firstOrNull { it.id == id } }
    if (m.tripSince != null && !m.stale) return Status("On a trip${loc.speed?.let { " · ${units.speed(it)}" } ?: ""}", Green)
    return Status("${if (place != null) "At ${place.name}" else "Away"} · ${ago(loc.at)}", if (m.stale) Orange else Green)
}

@Composable
fun Avatar(name: String, id: String, ring: Color?, size: Dp = 44.dp, avatarAt: Instant? = null) {
    var photo by remember(id, avatarAt) { mutableStateOf(Avatars.cached(id, avatarAt)) }
    LaunchedEffect(id, avatarAt) { if (photo == null) photo = Avatars.load(id, avatarAt) }
    Box(Modifier.size(size).clip(CircleShape).background(memberColor(id)), contentAlignment = Alignment.Center) {
        photo?.let { Image(it.asImageBitmap(), null, Modifier.size(size), contentScale = ContentScale.Crop) }
            ?: Text(initials(name), color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.36f).sp)
        if (ring != null) Surface(Modifier.size(size), shape = CircleShape, color = Color.Transparent, border = BorderStroke(3.dp, ring)) {}
    }
}

@Composable
fun Card(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainerLow, tonalElevation = 1.dp) { content() }
}

@Composable
fun Row2(title: String, value: String, valueColor: Color = Color.Unspecified, hint: String? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title)
            if (hint != null) Text(hint, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(value, color = if (valueColor == Color.Unspecified) MaterialTheme.colorScheme.onSurfaceVariant else valueColor)
    }
}

/** What the sharing banner says. The same logic backs the map, the Me tab and Diagnostics. */
fun sharingState(ctx: android.content.Context, paused: Boolean, running: Boolean): Status = when {
    paused -> Status("Sharing paused", Orange)
    !Sys.anyLocation(ctx) -> Status("Location is off for Hearth Locate", Orange)
    !Sys.locationServicesOn(ctx) -> Status("Phone location is turned off", Orange)
    !Sys.backgroundLocation(ctx) -> Status("Only sharing while the app is open", Orange)
    !running -> Status("Not sharing", Orange)
    else -> Status("Sharing your location", Green)
}

@Composable
fun SharingBanner(modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val tick = resumeTick()
    val members by core.store.members.collectAsStateWithLifecycle()
    val running by core.locationRunning.collectAsStateWithLifecycle()
    val paused = members.firstOrNull { it.id == core.creds.value?.userId }?.isPaused == true
    val s = remember(tick, paused, running) { sharingState(ctx, paused, running) }
    Surface(modifier, shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surface.copy(alpha = 0.92f), shadowElevation = 2.dp) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(s.color))
            Text(s.text, Modifier.padding(start = 8.dp), color = s.color, fontWeight = FontWeight.Medium, fontSize = 14.sp)
        }
    }
}

// --- bitmaps for map markers (osmdroid draws Drawables, not composables) -----------------------

fun avatarBitmap(m: Member, px: Int, photo: Bitmap? = null): Bitmap {
    val bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val ring = px * 0.07f
    p.color = ringColor(m).toArgb(); c.drawCircle(px / 2f, px / 2f, px / 2f, p)
    p.color = memberColor(m.id).toArgb(); c.drawCircle(px / 2f, px / 2f, px / 2f - ring, p)
    if (photo != null) {
        val inner = px - ring * 2
        val clip = android.graphics.Path().apply { addCircle(px / 2f, px / 2f, inner / 2f, android.graphics.Path.Direction.CW) }
        c.save(); c.clipPath(clip)
        c.drawBitmap(photo, null, RectF(ring, ring, px - ring, px - ring), Paint(Paint.FILTER_BITMAP_FLAG))
        c.restore()
    } else {
        p.color = android.graphics.Color.WHITE; p.textAlign = Paint.Align.CENTER; p.isFakeBoldText = true; p.textSize = px * 0.36f
        c.drawText(initials(m.name), px / 2f, px / 2f - (p.descent() + p.ascent()) / 2f, p)
    }
    return bmp
}

/** A small rounded chip with the place name. */
fun labelBitmap(text: String, density: Float): Bitmap {
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 12f * density; isFakeBoldText = true; color = 0xFF7C2D12.toInt() }
    val padX = 8f * density; val h = 22f * density
    val w = p.measureText(text) + padX * 2
    val bmp = Bitmap.createBitmap(w.toInt() + 1, h.toInt() + 1, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xE6FFFFFF.toInt() }
    c.drawRoundRect(RectF(0f, 0f, w, h), h / 2, h / 2, bg)
    c.drawText(text, padX, h / 2f - (p.descent() + p.ascent()) / 2f, p)
    return bmp
}
