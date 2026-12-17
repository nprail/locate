import XCTest
@testable import CirclePin

final class ModelsTests: XCTestCase {
    func testDecodesMemberFromServerJSON() throws {
        let json = """
        {"id":"u1","name":"Mia","role":"child","paused_at":null,"stale":false,"location_permission":"always",
         "place_ids":["p1"],"location":{"lat":45.5,"lon":-122.6,"accuracy":8.5,"speed":null,"battery":0.82,"at":"2026-12-09T16:00:00.123Z"}}
        """
        let m = try JSON.decoder.decode(Member.self, from: Data(json.utf8))
        XCTAssertEqual(m.role, .child)
        XCTAssertEqual(m.placeIds, ["p1"])
        XCTAssertEqual(m.location?.battery, 0.82)
        XCTAssertFalse(m.isPaused)
    }

    func testDatesWithoutFractionalSecondsDecode() throws {
        let e = try JSON.decoder.decode(EventItem.self, from: Data(#"{"id":"e","user_id":"u","place_id":null,"place_name":null,"type":"stale","ts":"2026-12-09T16:00:00Z"}"#.utf8))
        XCTAssertEqual(e.type, "stale")
    }

    func testUploadBodyIsSnakeCaseWithISODates() throws {
        let fix = Fix(ts: Date(timeIntervalSince1970: 0), lat: 1, lon: 2, accuracy: 5, speed: nil, battery: 0.5, source: "gps", heading: 270)
        let text = String(decoding: try JSON.encoder.encode(fix), as: UTF8.self)
        XCTAssertTrue(text.contains("1970-01-01T00:00:00.000Z"))
        XCTAssertTrue(text.contains("\"source\":\"gps\""))
        XCTAssertTrue(text.contains("\"heading\":270"))
        let none = Fix(ts: Date(timeIntervalSince1970: 0), lat: 1, lon: 2, accuracy: 5, speed: nil, battery: nil, source: "gps")
        XCTAssertFalse(String(decoding: try JSON.encoder.encode(none), as: UTF8.self).contains("heading")) // omitted, not null
    }

    func testInviteLinkParsing() {
        let link = InviteLink("https://locate.example.com/join/inv_abc123?x=1")
        XCTAssertEqual(link?.server.absoluteString, "https://locate.example.com")
        XCTAssertEqual(link?.token, "inv_abc123")
        XCTAssertNotNil(InviteLink("http://host:8080/prefix/join/inv_z"))
        XCTAssertNil(InviteLink("https://example.com/other"))
        XCTAssertNil(InviteLink("https://example.com/join/notatoken"))
    }

    func testEventText() {
        let e = EventItem(id: "1", userId: "u", placeId: "p", placeName: "School", type: "arrive", ts: Date())
        XCTAssertEqual(describe(e, name: "Mia"), "Mia arrived at School")
    }

    func testDecodesProfilePhotoVersion() throws {
        let base = #"{"id":"u1","name":"A","role":"member","paused_at":null,"stale":false,"location_permission":null,"place_ids":[],"trip_since":null,"location":null"#
        XCTAssertNil(try JSON.decoder.decode(Member.self, from: Data((base + "}").utf8)).avatarAt)
        let withPhoto = try JSON.decoder.decode(Member.self, from: Data((base + #","avatar_at":"2026-12-09T08:00:00.000Z"}"#).utf8))
        XCTAssertNotNil(withPhoto.avatarAt)
    }

    func testDecodesTripsAndTripState() throws {
        let json = """
        {"id":"t1","user_id":"u1","status":"active","mode":null,"started_at":"2026-12-09T08:00:00.000Z","ended_at":null,
         "distance_m":5400.4,"max_speed":9,"start_lat":45.5,"start_lon":-122.6,"start_place":"Home","end_lat":null,"end_lon":null,"end_place":null}
        """
        let t = try JSON.decoder.decode(Trip.self, from: Data(json.utf8))
        XCTAssertTrue(t.isActive)
        XCTAssertNil(t.mode)
        XCTAssertEqual(t.title, "Home → …")
        let done = try JSON.decoder.decode(Trip.self, from: Data(json.replacingOccurrences(of: "\"active\"", with: "\"done\"").replacingOccurrences(of: "\"mode\":null", with: "\"mode\":\"drive\"").utf8))
        XCTAssertEqual(done.mode, .drive)
        XCTAssertEqual(done.title, "Home → Away")
        let path = try JSON.decoder.decode(TripPath.self, from: Data(#"{"path":[[45.5,-122.6],[45.6,-122.5]]}"#.utf8))
        XCTAssertEqual(path.path.count, 2)
        let m = try JSON.decoder.decode(Member.self, from: Data(#"{"id":"u","name":"A","role":"member","paused_at":null,"stale":false,"location_permission":null,"place_ids":[],"trip_since":"2026-12-09T08:00:00Z","location":null}"#.utf8))
        XCTAssertNotNil(m.tripSince)
        let s = try JSON.decoder.decode(HouseholdSettings.self, from: Data(#"{"name":"H","retention_days":30,"trip_retention_days":null,"stale_minutes":30}"#.utf8))
        XCTAssertNil(s.tripRetentionDays)
    }

    func testFormatsDistancesAndSpeedsByUnitSystem() {
        XCTAssertEqual(Units.metric.speed(15), "54 km/h")
        XCTAssertEqual(Units.imperial.speed(15), "34 mph")
        XCTAssertEqual(Units.metric.distance(850), "850 m")
        XCTAssertEqual(Units.metric.distance(5400), "5.4 km")
        XCTAssertEqual(Units.imperial.distance(100), "328 ft")
        XCTAssertEqual(Units.imperial.distance(5400), "3.4 mi")
        XCTAssertEqual(Units.imperial.length(150), "492 ft")
        // The radius slider reads in feet but the server keeps metres.
        XCTAssertEqual(Units.imperial.radiusToMeters(500), 152)
        XCTAssertEqual(Units.imperial.radiusFromMeters(152), 499)
        XCTAssertEqual(Units.metric.radiusToMeters(150), 150)
    }

    func testDecodesHouseholdUnits() throws {
        let json = #"{"name":"The Parkers","retention_days":30,"trip_retention_days":null,"stale_minutes":45,"units":"imperial"}"#
        XCTAssertEqual(try JSON.decoder.decode(HouseholdSettings.self, from: Data(json.utf8)).units, .imperial)
    }
}
