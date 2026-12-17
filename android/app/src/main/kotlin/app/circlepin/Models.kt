package app.circlepin

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

// Shapes of the server API (docs/openapi.yaml), parsed with the built-in org.json.
// The server uses snake_case; Kotlin properties are camelCase.

enum class Role(val label: String) {
    ADMIN("Admin"), MEMBER("Member"), CHILD("Child");

    companion object {
        fun parse(s: String?) = entries.firstOrNull { it.name.equals(s, ignoreCase = true) } ?: MEMBER
    }
}

data class Loc(
    val lat: Double, val lon: Double,
    val accuracy: Double?, val speed: Double?,
    val battery: Double?, // 0..1
    val at: Instant,
    val heading: Double? = null, // degrees clockwise from north, as the phone reported it; null when it had no course
)

data class Member(
    val id: String,
    val name: String,
    val role: Role,
    val pausedAt: Instant?,
    val stale: Boolean,
    val locationPermission: String?,
    val placeIds: List<String>,
    val tripSince: Instant?, // set while the person is on a trip
    val location: Loc?,
    val avatarAt: Instant? = null, // when the profile photo last changed; null = none (also the cache key)
) {
    val isPaused get() = pausedAt != null
}

data class Place(val id: String, val name: String, val lat: Double, val lon: Double, val radiusM: Int)

data class EventItem(
    val id: String, val userId: String, val placeId: String?, val placeName: String?,
    val type: String, val ts: Instant,
)

data class Settings(val name: String, val retentionDays: Int, val tripRetentionDays: Int?, val staleMinutes: Int, val units: Units = Units.METRIC)

enum class TripMode(val label: String) {
    WALK("Walk"), BIKE("Ride"), DRIVE("Drive");

    companion object { fun parse(s: String?) = entries.firstOrNull { it.name.equals(s, ignoreCase = true) } }
}

/** A trip derived by the server from position fixes. `mode` is null until the trip ends. */
data class Trip(
    val id: String, val userId: String, val active: Boolean, val mode: TripMode?,
    val startedAt: Instant, val endedAt: Instant?,
    val distanceM: Double, val maxSpeed: Double, // m/s
    val startPlace: String?, val endPlace: String?,
) {
    /** "Home → School". An unnamed end is just "Away"; a trip in progress has no end yet. */
    val title get() = "${startPlace ?: "Away"} → ${if (active) "…" else (endPlace ?: "Away")}"
    val duration: java.time.Duration get() = java.time.Duration.between(startedAt, endedAt ?: Instant.now())
    val averageSpeed get() = duration.seconds.takeIf { it > 0 }?.let { distanceM / it } ?: 0.0
}

/** Drive time from you to a member. `estimate` is a straight-line guess, otherwise a real route. */
data class Eta(val minutes: Int, val distanceM: Double, val estimate: Boolean)

fun parseEta(o: JSONObject) = Eta(o.getInt("minutes"), o.getDouble("distance_m"), o.getString("method") == "estimate")

/** One location fix, as uploaded (and as returned by the history endpoint). */
data class Fix(
    val ts: Instant, val lat: Double, val lon: Double,
    val accuracy: Double?, val speed: Double?, val battery: Double?,
    val source: String = "gps",
    val heading: Double? = null, // GPS course, degrees clockwise from north; null when invalid
) {
    fun toJson() = JSONObject().apply {
        put("ts", ts.toString())
        put("lat", lat)
        put("lon", lon)
        accuracy?.let { put("accuracy", it) }
        speed?.let { put("speed", it) }
        heading?.let { put("heading", it) }
        battery?.let { put("battery", it) }
        put("source", source)
    }
}

// --- parsing ---------------------------------------------------------------------------------

private fun JSONObject.dbl(k: String): Double? = if (isNull(k)) null else optDouble(k).takeUnless { it.isNaN() }
private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k)
private fun JSONObject.time(k: String): Instant? = str(k)?.let { Instant.parse(it) }

fun <T> JSONArray.map(f: (JSONObject) -> T): List<T> = (0 until length()).map { f(getJSONObject(it)) }

fun parseMember(o: JSONObject) = Member(
    id = o.getString("id"),
    name = o.getString("name"),
    role = Role.parse(o.getString("role")),
    pausedAt = o.time("paused_at"),
    stale = o.optBoolean("stale"),
    locationPermission = o.str("location_permission"),
    placeIds = o.optJSONArray("place_ids")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList(),
    tripSince = o.time("trip_since"),
    location = o.optJSONObject("location")?.let {
        Loc(it.getDouble("lat"), it.getDouble("lon"), it.dbl("accuracy"), it.dbl("speed"), it.dbl("battery"), Instant.parse(it.getString("at")), it.dbl("heading"))
    },
    avatarAt = o.time("avatar_at"),
)

fun parsePlace(o: JSONObject) = Place(o.getString("id"), o.getString("name"), o.getDouble("lat"), o.getDouble("lon"), o.getInt("radius_m"))

fun parseEvent(o: JSONObject) = EventItem(
    o.getString("id"), o.getString("user_id"), o.str("place_id"), o.str("place_name"), o.getString("type"), Instant.parse(o.getString("ts")),
)

fun parseSettings(o: JSONObject) =
    Settings(o.getString("name"), o.getInt("retention_days"), if (o.isNull("trip_retention_days")) null else o.getInt("trip_retention_days"), o.getInt("stale_minutes"), Units.parse(o.optString("units")))

fun parseTrip(o: JSONObject) = Trip(
    id = o.getString("id"), userId = o.getString("user_id"), active = o.getString("status") == "active",
    mode = TripMode.parse(o.str("mode")), startedAt = Instant.parse(o.getString("started_at")), endedAt = o.time("ended_at"),
    distanceM = o.optDouble("distance_m", 0.0), maxSpeed = o.optDouble("max_speed", 0.0),
    startPlace = o.str("start_place"), endPlace = o.str("end_place"),
)

/** GET /v1/trips/{id} adds the simplified path as [lat, lon] pairs. */
fun parseTripPath(o: JSONObject): List<Pair<Double, Double>> =
    o.getJSONArray("path").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getDouble(0) to p.getDouble(1) } } }

fun parseFix(o: JSONObject) = Fix(Instant.parse(o.getString("ts")), o.getDouble("lat"), o.getDouble("lon"), o.dbl("accuracy"), o.dbl("speed"), o.dbl("battery"), o.str("source") ?: "gps", o.dbl("heading"))

// --- text ------------------------------------------------------------------------------------

fun durationText(d: java.time.Duration): String {
    val min = maxOf(1, d.toMinutes())
    return if (min < 60) "$min min" else "${min / 60} h ${min % 60} min"
}

/** Human text for a timeline event. */
fun describe(e: EventItem, name: String) = when (e.type) {
    "arrive" -> "$name arrived at ${e.placeName ?: "a place"}"
    "leave" -> "$name left ${e.placeName ?: "a place"}"
    "paused" -> "$name paused location sharing"
    "resumed" -> "$name resumed location sharing"
    "stale" -> "$name hasn't reported in a while"
    "permission_revoked" -> "$name turned off location permission"
    else -> "$name: ${e.type}"
}

/** What a user typed or pasted when joining: `https://host/join/inv_…` or a bare `inv_…` token. */
data class InviteLink(val server: String?, val token: String) {
    companion object {
        fun parse(text: String): InviteLink? {
            val s = text.trim()
            if (s.startsWith("inv_") && !s.contains('/')) return InviteLink(null, s)
            val m = Regex("""^(https?://[^/\s]+)/join/(inv_[A-Za-z0-9_-]+)""").find(s) ?: return null
            return InviteLink(m.groupValues[1], m.groupValues[2])
        }
    }
}
