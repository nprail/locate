package app.hearthlocate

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
        assertEquals(parseFix(j).lat, 37.77, 1e-9)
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
}
