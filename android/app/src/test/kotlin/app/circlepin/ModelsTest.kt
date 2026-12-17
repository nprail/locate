package app.circlepin

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class ModelsTest {
    @Test fun parsesMemberWithLocation() {
        val m = parseMember(JSONObject("""{"id":"u1","name":"Jen Parker","role":"admin","paused_at":null,"stale":false,
            "location_permission":"always","place_ids":["p1"],
            "location":{"lat":45.5,"lon":-122.6,"accuracy":8,"speed":null,"battery":0.64,"at":"2026-12-09T16:14:06.104Z"}}"""))
        assertEquals(Role.ADMIN, m.role)
        assertFalse(m.isPaused)
        assertEquals(listOf("p1"), m.placeIds)
        assertEquals(0.64, m.location!!.battery!!, 1e-9)
        assertNull(m.location!!.speed)
        assertEquals(Instant.parse("2026-12-09T16:14:06.104Z"), m.location!!.at)
    }

    @Test fun parsesMemberWithoutLocationAndPaused() {
        val m = parseMember(JSONObject("""{"id":"u2","name":"Mia","role":"child","paused_at":"2026-12-09T12:00:00Z","stale":false,
            "location_permission":null,"place_ids":[],"location":null}"""))
        assertTrue(m.isPaused)
        assertNull(m.location)
        assertNull(m.locationPermission)
        assertEquals(Role.CHILD, m.role)
    }

    @Test fun fixEncodesSnakeCaseAndSkipsNulls() {
        val j = Fix(Instant.parse("2026-12-09T16:00:00Z"), 37.77, -122.41, 8.0, null, 0.82, "gps").toJson()
        assertEquals("2026-12-09T16:00:00Z", j.getString("ts"))
        assertEquals("gps", j.getString("source"))
        assertFalse(j.has("speed"))
        assertFalse(j.has("heading"))
        assertEquals(parseFix(j).lat, 37.77, 1e-9)
        val h = Fix(Instant.parse("2026-12-09T16:00:00Z"), 37.77, -122.41, 8.0, 5.0, 0.82, "gps", heading = 270.0).toJson()
        assertEquals(270.0, h.getDouble("heading"), 1e-9)
        assertEquals(270.0, parseFix(h).heading!!, 1e-9)
    }

    @Test fun parsesPlacesAndEvents() {
        val p = JSONArray("""[{"id":"p","name":"Home","lat":1,"lon":2,"radius_m":150}]""").map(::parsePlace).single()
        assertEquals(150, p.radiusM)
        val e = parseEvent(JSONObject("""{"id":"e","user_id":"u","place_id":null,"place_name":null,"type":"paused","ts":"2026-12-09T12:00:00Z"}"""))
        assertEquals("Mia paused location sharing", describe(e, "Mia"))
        assertEquals("Jen arrived at Home", describe(e.copy(type = "arrive", placeName = "Home"), "Jen"))
        assertEquals("Jen left a place", describe(e.copy(type = "leave"), "Jen"))
    }

    @Test fun parsesInviteLinks() {
        assertEquals(InviteLink("https://fam.example.com", "inv_abc-123"), InviteLink.parse("https://fam.example.com/join/inv_abc-123"))
        assertEquals(InviteLink("http://10.0.2.2:8080", "inv_x"), InviteLink.parse(" http://10.0.2.2:8080/join/inv_x\n"))
        assertEquals(InviteLink(null, "inv_zzz"), InviteLink.parse("inv_zzz"))
        assertNull(InviteLink.parse("hello"))
        assertNull(InviteLink.parse("https://example.com/other"))
    }

    @Test fun normalizesServerAddresses() {
        assertEquals("https://fam.example.com", Api.normalizeServer("fam.example.com/"))
        assertEquals("http://10.0.2.2:8080", Api.normalizeServer("http://10.0.2.2:8080"))
        assertEquals("wss://fam.example.com/v1/live", Api.liveUrl("https://fam.example.com"))
        assertEquals("ws://10.0.2.2:8080/v1/live", Api.liveUrl("http://10.0.2.2:8080/"))
    }

    private val tripJson = """{"id":"t1","user_id":"u1","status":"done","mode":"drive","started_at":"2026-12-09T08:00:00.000Z",
        "ended_at":"2026-12-09T08:10:00.000Z","distance_m":5400.4,"max_speed":9,"start_lat":45.5,"start_lon":-122.6,
        "start_place":"Home","end_lat":45.6,"end_lon":-122.5,"end_place":null}"""

    @Test fun parsesTrips() {
        val t = parseTrip(JSONObject(tripJson))
        assertEquals(TripMode.DRIVE, t.mode)
        assertFalse(t.active)
        assertEquals("Home → Away", t.title)
        assertEquals(600, t.duration.seconds)
        assertEquals(9.0, t.averageSpeed, 0.01)
        val live = parseTrip(JSONObject(tripJson.replace("\"done\"", "\"active\"").replace("\"mode\":\"drive\"", "\"mode\":null")))
        assertNull(live.mode)
        assertEquals("Home → …", live.title)
    }

    @Test fun parsesTripPathAndMemberTripState() {
        assertEquals(listOf(45.5 to -122.6, 45.6 to -122.5), parseTripPath(JSONObject("""{"path":[[45.5,-122.6],[45.6,-122.5]]}""")))
        val m = parseMember(JSONObject("""{"id":"u1","name":"A","role":"member","paused_at":null,"stale":false,"location_permission":null,
            "place_ids":[],"trip_since":"2026-12-09T08:00:00Z","location":null}"""))
        assertEquals(Instant.parse("2026-12-09T08:00:00Z"), m.tripSince)
    }

    @Test fun parsesProfilePhotoVersion() {
        val base = """{"id":"u1","name":"A","role":"member","paused_at":null,"stale":false,"location_permission":null,"place_ids":[],"trip_since":null,"location":null"""
        assertNull(parseMember(JSONObject("$base}")).avatarAt)
        assertEquals(Instant.parse("2026-12-09T08:00:00Z"), parseMember(JSONObject("$base,\"avatar_at\":\"2026-12-09T08:00:00Z\"}")).avatarAt)
    }

    @Test fun parsesTripRetentionSetting() {
        assertNull(parseSettings(JSONObject("""{"name":"H","retention_days":30,"trip_retention_days":null,"stale_minutes":30}""")).tripRetentionDays)
        assertEquals(90, parseSettings(JSONObject("""{"name":"H","retention_days":30,"trip_retention_days":90,"stale_minutes":30}""")).tripRetentionDays)
    }

    @Test fun parsesHouseholdUnits() {
        fun units(extra: String) = parseSettings(JSONObject("""{"name":"H","retention_days":30,"trip_retention_days":null,"stale_minutes":30$extra}""")).units
        assertEquals(Units.IMPERIAL, units(""","units":"imperial""""))
        assertEquals(Units.METRIC, units(""","units":"metric""""))
        assertEquals(Units.METRIC, units("")) // a server from before the setting
    }

    @Test fun distancesAndSpeedsFollowTheUnitSystem() {
        java.util.Locale.setDefault(java.util.Locale.US)
        assertEquals("54 km/h", Units.METRIC.speed(15.0))
        assertEquals("34 mph", Units.IMPERIAL.speed(15.0))
        assertEquals("850 m", Units.METRIC.distance(850.0))
        assertEquals("5.4 km", Units.METRIC.distance(5400.0))
        assertEquals("328 ft", Units.IMPERIAL.distance(100.0))
        assertEquals("3.4 mi", Units.IMPERIAL.distance(5400.0))
        assertEquals("492 ft", Units.IMPERIAL.length(150.0))
        // The radius slider reads in feet but the server keeps metres.
        assertEquals(152, Units.IMPERIAL.radiusToMeters(500f))
        assertEquals(499f, Units.IMPERIAL.radiusFromMeters(152))
        assertEquals(150, Units.METRIC.radiusToMeters(150f))
    }
}
