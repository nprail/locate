import XCTest
@testable import CirclePin

final class MotionTests: XCTestCase {
    private let m = 111_320.0
    private let t0: TimeInterval = 1_000_000

    /// A fix `north` metres north of 45°N, `at` seconds after t0.
    private func fix(north: Double, at: TimeInterval, speed: Double? = nil, accuracy: Double? = 8) -> MotionFix {
        MotionFix(lat: 45 + north / m, lon: -122, at: t0 + at, accuracy: accuracy, speed: speed)
    }

    func testVelocityHeadingAndSpeedFromTwoFixes() throws {
        let v = try XCTUnwrap(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 300, at: 20)))
        XCTAssertEqual(v.speed, 15, accuracy: 0.01) // derived: 300 m in 20 s
        XCTAssertEqual(v.heading, 0, accuracy: 0.1) // due north
        XCTAssertEqual(v.maxAhead, 25, accuracy: 0.01) // 1.25 x the 20 s gap
        let east = try XCTUnwrap(Motion.velocity(from: MotionFix(lat: 45, lon: -122, at: t0, accuracy: nil, speed: nil),
                                                 to: MotionFix(lat: 45, lon: -122 + 40 / (m * cos(45 * .pi / 180)), at: t0 + 20, accuracy: nil, speed: nil)))
        XCTAssertEqual(east.heading, 90, accuracy: 0.1)
    }

    func testReportedHeadingProjectsEvenAFirstFix() throws {
        var f = fix(north: 0, at: 0, speed: 10)
        f.heading = 90
        let v = try XCTUnwrap(Motion.velocity(from: nil, to: f))
        XCTAssertEqual(v.heading, 90, accuracy: 0.01)
        XCTAssertEqual(v.east, 10, accuracy: 0.01)
        XCTAssertEqual(v.north, 0, accuracy: 0.01)
        XCTAssertEqual(v.maxAhead, 25, accuracy: 0.01) // assumed 20 s between fixes
        // the phone's course beats the bearing between fixes, which lags in a turn
        var turned = fix(north: 300, at: 20, speed: 15)
        turned.heading = 90
        XCTAssertEqual(try XCTUnwrap(Motion.velocity(from: fix(north: 0, at: 0), to: turned)).heading, 90, accuracy: 0.01)
        // no speed to go with the course, and nothing to derive one from: no velocity
        var bare = fix(north: 0, at: 0)
        bare.heading = 90
        XCTAssertNil(Motion.velocity(from: nil, to: bare))
        // a first fix with a speed but no course can't be projected
        XCTAssertNil(Motion.velocity(from: nil, to: fix(north: 0, at: 0, speed: 10)))
        // a junk course is ignored in favour of the bearing
        var junk = fix(north: 300, at: 20)
        junk.heading = 400
        XCTAssertEqual(try XCTUnwrap(Motion.velocity(from: fix(north: 0, at: 0), to: junk)).heading, 0, accuracy: 0.1)
    }

    func testReportedSpeedWinsOverDerived() throws {
        let v = try XCTUnwrap(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 300, at: 20, speed: 20)))
        XCTAssertEqual(v.speed, 20, accuracy: 0.01)
    }

    func testNoVelocityWhenStandingJitteringOrFarApart() {
        XCTAssertNil(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 10, at: 10, accuracy: 8))) // under 15 m
        XCTAssertNil(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 40, at: 10, accuracy: 60))) // inside its accuracy
        XCTAssertNil(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 30, at: 60))) // 0.5 m/s: standing
        XCTAssertNil(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 3000, at: 400))) // too long a gap
        XCTAssertNil(Motion.velocity(from: fix(north: 0, at: 10), to: fix(north: 300, at: 10))) // no time between them
    }

    func testProjectionStopsAtTheCap() throws {
        let v = try XCTUnwrap(Motion.velocity(from: fix(north: 0, at: 0), to: fix(north: 300, at: 20)))
        let cur = LatLon(lat: 45 + 300 / m, lon: -122)
        XCTAssertEqual(Motion.metres(cur, Motion.project(cur, v, age: 10)).n, 150, accuracy: 0.5)
        XCTAssertEqual(Motion.metres(cur, Motion.project(cur, v, age: 600)).n, 15 * 25, accuracy: 0.5)
        XCTAssertEqual(Motion.project(cur, nil, age: 10), cur)
    }

    func testMarkerNeverJumpsAsFixesArrive() {
        // Driving north at 15 m/s with a fix every 20 s, each arriving 3 s late.
        var track = MotionTrack(fix(north: 0, at: 0), frozen: false)
        track.update(fix(north: 300, at: 20), frozen: false, now: t0 + 20)
        var last: Double?
        var worst = 0.0
        var now = t0 + 26 // let the first glide finish
        while now < t0 + 120 {
            let k = Int((now - t0 - 3) / 20)
            if k >= 2, track.cur.at < t0 + Double(k) * 20 {
                track.update(fix(north: 300 * Double(k), at: Double(k) * 20), frozen: false, now: now)
            }
            let y = (track.position(now: now).pos.lat - 45) * m
            if let last { worst = max(worst, abs(y - last)) }
            last = y
            now += 0.016
        }
        XCTAssertLessThan(worst, 0.5) // 15 m/s * 16 ms = 0.24 m a frame; a snap would be metres
    }

    func testStopPullsMarkerBackSmoothlyThenSettles() {
        var track = MotionTrack(fix(north: 0, at: 0), frozen: false)
        track.update(fix(north: 300, at: 20), frozen: false, now: t0 + 20)
        var now = t0 + 20.0
        while now < t0 + 38 { _ = track.position(now: now); now += 0.016 }
        track.update(fix(north: 302, at: 40, speed: 0), frozen: false, now: t0 + 40) // they stopped
        var p = track.position(now: t0 + 40)
        while now < t0 + 48 { now += 0.016; p = track.position(now: now) }
        XCTAssertEqual((p.pos.lat - 45) * m, 302, accuracy: 0.5)
        XCTAssertFalse(p.active)
    }

    func testPausedMemberIsNotProjected() {
        var track = MotionTrack(fix(north: 0, at: 0), frozen: true)
        track.update(fix(north: 300, at: 20), frozen: true, now: t0 + 20)
        let p = track.position(now: t0 + 30)
        XCTAssertEqual((p.pos.lat - 45) * m, 300, accuracy: 0.5)
    }

    func testOldOrRepeatedFixesAreIgnored() {
        var track = MotionTrack(fix(north: 300, at: 20), frozen: false)
        track.update(fix(north: 0, at: 0), frozen: false, now: t0 + 30)
        XCTAssertEqual(track.cur.at, t0 + 20)
        XCTAssertNil(track.velocity)
    }

    @MainActor func testTrackerPublishesPositionsOnlyForLocatedMembers() {
        let loc = MemberLocation(lat: 45, lon: -122, accuracy: 8, speed: nil, battery: 0.5, at: Date(timeIntervalSince1970: t0))
        let a = Member(id: "a", name: "A", role: .member, pausedAt: nil, avatarAt: nil, stale: false, locationPermission: nil, placeIds: [], tripSince: nil, location: loc)
        var b = a; b.id = "b"; b.location = nil
        let tracker = MotionTracker()
        tracker.advance([a, b], now: Date(timeIntervalSince1970: t0))
        XCTAssertEqual(tracker.positions, ["a": LatLon(lat: 45, lon: -122)])
    }
}
