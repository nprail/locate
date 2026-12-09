package app.hearthlocate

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
)

data class Member(
    val id: String,
    val name: String,
    val role: Role,
    val pausedAt: Instant?,
    val stale: Boolean,
    val locationPermission: String?,
    val placeIds: List<String>,
    val location: Loc?,
) {
    val isPaused get() = pausedAt != null
}

data class Place(val id: String, val name: String, val lat: Double, val lon: Double, val radiusM: Int)

data class EventItem(
    val id: String, val userId: String, val placeId: String?, val placeName: String?,
    val type: String, val ts: Instant,
)

data class Settings(val name: String, val retentionDays: Int, val staleMinutes: Int)

/** One location fix, as uploaded (and as returned by the history endpoint). */
data class Fix(
    val ts: Instant, val lat: Double, val lon: Double,
    val accuracy: Double?, val speed: Double?, val battery: Double?,
    val source: String = "gps",
) {
    fun toJson() = JSONObject().apply {
        put("ts", ts.toString())
        put("lat", lat)
        put("lon", lon)
        accuracy?.let { put("accuracy", it) }
        speed?.let { put("speed", it) }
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
    location = o.optJSONObject("location")?.let {
        Loc(it.getDouble("lat"), it.getDouble("lon"), it.dbl("accuracy"), it.dbl("speed"), it.dbl("battery"), Instant.parse(it.getString("at")))
    },
)

fun parsePlace(o: JSONObject) = Place(o.getString("id"), o.getString("name"), o.getDouble("lat"), o.getDouble("lon"), o.getInt("radius_m"))

fun parseEvent(o: JSONObject) = EventItem(
    o.getString("id"), o.getString("user_id"), o.str("place_id"), o.str("place_name"), o.getString("type"), Instant.parse(o.getString("ts")),
)

fun parseSettings(o: JSONObject) = Settings(o.getString("name"), o.getInt("retention_days"), o.getInt("stale_minutes"))

fun parseFix(o: JSONObject) = Fix(Instant.parse(o.getString("ts")), o.getDouble("lat"), o.getDouble("lon"), o.dbl("accuracy"), o.dbl("speed"), o.dbl("battery"), o.str("source") ?: "gps")

// --- text ------------------------------------------------------------------------------------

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
