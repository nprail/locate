import XCTest
@testable import HearthLocate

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
        let fix = Fix(ts: Date(timeIntervalSince1970: 0), lat: 1, lon: 2, accuracy: 5, speed: nil, battery: 0.5, source: "gps")
        let text = String(decoding: try JSON.encoder.encode(fix), as: UTF8.self)
        XCTAssertTrue(text.contains("1970-01-01T00:00:00.000Z"))
        XCTAssertTrue(text.contains("\"source\":\"gps\""))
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
}
