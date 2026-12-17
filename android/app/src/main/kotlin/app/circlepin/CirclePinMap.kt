package app.circlepin

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.FillLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.expressions.Expression.get
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point
import org.maplibre.geojson.Polygon
import kotlin.math.cos
import java.time.Instant
import kotlinx.coroutines.delay

/** A circle being placed in the place editor. */
data class Draft(val lat: Double, val lon: Double, val radiusM: Int)

/** Ask the map to fly somewhere. `nonce` makes asking for the same spot twice work. */
data class FlyTo(val lat: Double, val lon: Double, val zoom: Double = 15.0, val nonce: Int = 0)

private const val PLACES = "places"
private const val TRAIL = "trail"
private const val DRAFT = "draft"
private const val PLACE_LABELS = "place-labels"
private const val MEMBERS = "members"

private fun circle(lat: Double, lon: Double, radiusM: Double, steps: Int = 64): Polygon {
    val dLat = radiusM / 111_320.0
    val dLon = radiusM / (111_320.0 * cos(Math.toRadians(lat)).coerceAtLeast(0.01))
    val ring = (0..steps).map { i ->
        val a = 2 * Math.PI * (i % steps) / steps
        Point.fromLngLat(lon + dLon * kotlin.math.cos(a), lat + dLat * kotlin.math.sin(a))
    }
    return Polygon.fromLngLats(listOf(ring))
}

/** The style image for a member's marker; changes when their name, ring colour or photo does. */
private fun markerKey(mem: Member, hasPhoto: Boolean) =
    "av-${mem.id}-${mem.name}-${ringColor(mem).value}-${if (hasPhoto) mem.avatarAt else ""}"

/**
 * The one map used everywhere: a MapLibre vector map (style from the server) with place circles and
 * labels, member avatars, an optional trail, and an optional draft circle for the place editor.
 * Everything is plain GeoJSON sources, re-filled whenever the inputs change.
 */
@Composable
fun CirclePinMap(
    modifier: Modifier = Modifier,
    members: List<Member> = emptyList(),
    places: List<Place> = emptyList(),
    trail: List<LatLng> = emptyList(),
    trailColor: Int = 0xFF2563EB.toInt(),
    draft: Draft? = null,
    flyTo: FlyTo? = null,
    fitToMembers: Boolean = false,
    start: LatLng? = null,
    onMemberTap: (Member) -> Unit = {},
    onMapTap: ((Double, Double) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val styleUrl by core.store.mapStyleUrl.collectAsStateWithLifecycle()
    val density = ctx.resources.displayMetrics.density
    val mapView = remember { MapView(ctx) }
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var styleReady by remember { mutableStateOf(false) }
    val fitted = remember { booleanArrayOf(false) }
    val tap by rememberUpdatedState(onMapTap)
    val memberTap by rememberUpdatedState(onMemberTap)
    val currentMembers by rememberUpdatedState(members)

    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_CREATE -> mapView.onCreate(null)
                Lifecycle.Event.ON_START -> mapView.onStart()
                Lifecycle.Event.ON_RESUME -> mapView.onResume()
                Lifecycle.Event.ON_PAUSE -> mapView.onPause()
                Lifecycle.Event.ON_STOP -> mapView.onStop()
                Lifecycle.Event.ON_DESTROY -> mapView.onDestroy()
                else -> {}
            }
        }
        owner.lifecycle.addObserver(obs)
        onDispose {
            owner.lifecycle.removeObserver(obs)
            // Only if the screen left while the activity lives on; otherwise ON_DESTROY already ran.
            if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.CREATED)) { mapView.onPause(); mapView.onStop(); mapView.onDestroy() }
        }
    }

    // Load the map, then (re)build the layers whenever the style changes.
    LaunchedEffect(styleUrl) {
        styleReady = false
        mapView.getMapAsync { m ->
            if (map == null) {
                map = m
                m.uiSettings.isRotateGesturesEnabled = false
                m.uiSettings.isLogoEnabled = false
                m.uiSettings.isAttributionEnabled = true
                m.uiSettings.setAttributionMargins((8 * density).toInt(), 0, 0, (8 * density).toInt())
                start?.let { m.moveCamera(CameraUpdateFactory.newLatLngZoom(it, 14.0)) }
                    ?: m.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(39.0, -98.0), 3.0))
                m.addOnMapClickListener { ll ->
                    val hit = m.queryRenderedFeatures(m.projection.toScreenLocation(ll), MEMBERS).firstOrNull()
                    val member = hit?.getStringProperty("id")?.let { id -> currentMembers.firstOrNull { it.id == id } }
                    if (member != null) { memberTap(member); true }
                    else tap?.let { it(ll.latitude, ll.longitude); true } ?: false
                }
            }
            m.setStyle(Style.Builder().fromUri(styleUrl)) { style ->
                for (id in listOf(PLACES, TRAIL, DRAFT, PLACE_LABELS, MEMBERS)) style.addSource(GeoJsonSource(id, FeatureCollection.fromFeatures(emptyList<Feature>())))
                style.addLayer(FillLayer("places-fill", PLACES).withProperties(fillColor("#2A7F79"), fillOpacity(0.14f)))
                style.addLayer(LineLayer("places-line", PLACES).withProperties(lineColor("#1F5F5B"), lineWidth(1.5f)))
                style.addLayer(LineLayer("trail", TRAIL).withProperties(lineColor(trailColor), lineWidth(4f), lineOpacity(0.85f), lineCap("round"), lineJoin("round")))
                style.addLayer(FillLayer("draft-fill", DRAFT).withProperties(fillColor("#2563EB"), fillOpacity(0.15f)))
                style.addLayer(LineLayer("draft-line", DRAFT).withProperties(lineColor("#2563EB"), lineWidth(2f), lineDasharray(arrayOf(2f, 2f))))
                style.addLayer(
                    SymbolLayer("place-labels", PLACE_LABELS).withProperties(
                        textField(get("name")), textSize(12f), textColor("#164A47"), textHaloColor("#FFFFFF"), textHaloWidth(2f),
                        textFont(arrayOf("Noto Sans Bold")), textAllowOverlap(true), textOffset(arrayOf(0f, 0.8f)), textAnchor("top"),
                    ),
                )
                style.addLayer(SymbolLayer(MEMBERS, MEMBERS).withProperties(iconImage(get("img")), iconAllowOverlap(true), iconIgnorePlacement(true)))
                styleReady = true
            }
        }
    }

    // Keep the data in sync with the inputs.
    // Photos arrive after the markers are first drawn; bump this to redraw them.
    var photos by remember { mutableIntStateOf(0) }
    // Keyed on the photo versions only, so a live position update neither restarts the loads nor retries a failed one.
    val photoKeys = members.map { it.id to it.avatarAt }
    LaunchedEffect(photoKeys) {
        for (mem in members) if (mem.avatarAt != null && Avatars.cached(mem.id, mem.avatarAt) == null && Avatars.load(mem.id, mem.avatarAt) != null) photos++
    }
    // Where each member marker is drawn between fixes (see Motion.kt).
    val tracker = remember { MotionTracker() }
    LaunchedEffect(styleReady, members, places, trail, draft, photos) {
        val m = map ?: return@LaunchedEffect
        if (!styleReady) return@LaunchedEffect
        val style = m.style ?: return@LaunchedEffect
        val located = members.filter { it.location != null }
        run {
            fun src(id: String) = style.getSourceAs<GeoJsonSource>(id)
            src(PLACES)?.setGeoJson(FeatureCollection.fromFeatures(places.map { Feature.fromGeometry(circle(it.lat, it.lon, it.radiusM.toDouble())) }))
            src(PLACE_LABELS)?.setGeoJson(FeatureCollection.fromFeatures(places.map { p ->
                Feature.fromGeometry(Point.fromLngLat(p.lon, p.lat)).also { it.addStringProperty("name", p.name) }
            }))
            src(TRAIL)?.setGeoJson(
                FeatureCollection.fromFeatures(if (trail.size > 1) listOf(Feature.fromGeometry(LineString.fromLngLats(trail.map { Point.fromLngLat(it.longitude, it.latitude) }))) else emptyList()),
            )
            src(DRAFT)?.setGeoJson(FeatureCollection.fromFeatures(draft?.let { listOf(Feature.fromGeometry(circle(it.lat, it.lon, it.radiusM.toDouble()))) } ?: emptyList()))
            style.getLayer("trail")?.setProperties(lineColor(trailColor))
            for (mem in located) {
                val photo = Avatars.cached(mem.id, mem.avatarAt)
                val key = markerKey(mem, photo != null)
                if (style.getImage(key) == null) style.addImage(key, avatarBitmap(mem, (48 * density).toInt(), photo))
            }
            // Fit everyone once, as soon as someone has a location.
            if (fitToMembers && !fitted[0] && located.isNotEmpty()) {
                fitted[0] = true
                val pts = located.map { LatLng(it.location!!.lat, it.location.lon) }
                if (pts.size == 1) m.moveCamera(CameraUpdateFactory.newLatLngZoom(pts[0], 15.0))
                else m.moveCamera(CameraUpdateFactory.newLatLngBounds(LatLngBounds.Builder().includes(pts).build(), (80 * density).toInt()))
            }
        }
        // Draw the members where the tracker says they are, and keep going while any is still moving.
        val source = style.getSourceAs<GeoJsonSource>(MEMBERS) ?: return@LaunchedEffect
        while (true) {
            val active = tracker.advance(located, Instant.now())
            source.setGeoJson(FeatureCollection.fromFeatures(located.map { mem ->
                val p = tracker.positions.getValue(mem.id)
                Feature.fromGeometry(Point.fromLngLat(p.lon, p.lat)).also {
                    it.addStringProperty("id", mem.id)
                    it.addStringProperty("img", markerKey(mem, Avatars.cached(mem.id, mem.avatarAt) != null))
                }
            }))
            if (!active) break
            delay(50)
        }
    }

    LaunchedEffect(flyTo, map) {
        val f = flyTo ?: return@LaunchedEffect
        map?.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(f.lat, f.lon), f.zoom))
    }

    AndroidView({ mapView }, modifier)
}
