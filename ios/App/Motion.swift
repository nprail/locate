import Foundation
import Observation

// Smooth member markers between location fixes.
//
// Fixes arrive every 10-30 s while someone is moving, so a marker that jumps to each one leaps along the road.
// From the phone's reported heading and speed (or, failing that, the last two fixes) we infer a velocity, project the person ahead along it until the next fix is
// due, and glide the marker toward that projection instead of snapping. A fix that disagrees with the projection
// (a turn, a stop) pulls the marker over in about two seconds rather than teleporting it.
//
// Display only: nothing here is uploaded or stored. The web app (`motion.ts`) and Android (`Motion.kt`) implement
// the same algorithm with the same constants.

struct LatLon: Equatable {
    var lat: Double
    var lon: Double
}

struct MotionFix {
    var lat: Double
    var lon: Double
    var at: TimeInterval // seconds since 1970
    var accuracy: Double?
    var speed: Double? // m/s
    var heading: Double? // degrees clockwise from north, as the phone reported it
}

extension MotionFix {
    init(_ l: MemberLocation) {
        self.init(lat: l.lat, lon: l.lon, at: l.at.timeIntervalSince1970, accuracy: l.accuracy, speed: l.speed, heading: l.heading)
    }
}

struct Velocity: Equatable {
    var east: Double // m/s
    var north: Double // m/s
    var speed: Double // m/s
    var heading: Double // degrees clockwise from north
    var decel: Double // m/s2 the person is slowing by (0 = steady speed)
    var maxAhead: TimeInterval // how far past the last fix to project
}

enum Motion {
    static let minSpeed = 1.0 // m/s: slower than a stroll is standing still
    static let minStep = 15.0 // m: fixes closer than this (or than their accuracy) say nothing about direction
    static let defaultGap = 20.0 // s: assumed time between fixes when there is no earlier one to measure
    static let maxGap = 180.0 // s: fixes further apart than this can't give a velocity (same cutoff as trips)
    static let minAhead = 8.0 // s: always project at least this far...
    static let maxAhead = 30.0 // s: ...and never further than this
    static let aheadFactor = 1.25 // project up to 1.25x the gap between the last two fixes: the next one is due by then
    static let ease = 3.0 // s: the last stretch of the projection slows to a stop instead of halting dead
    static let maxDecel = 6.0 // m/s2: braking harder than this is never extrapolated
    static let minSpeedDrop = 1.0 // m/s: slower than the last fix by this much counts as braking
    static let turnDegrees = 30.0 // heading changing by more than this between fixes means a turn
    static let turnAhead = 2.0 // s: ...and nothing is projected through it
    static let tau = 0.8 // s: the marker closes ~63% of its distance to the projection each tau
    static let snap = 2000.0 // m: further away than this, jump rather than glide
    static let maxFrame = 2.0 // s: no frames for this long (app in background), jump rather than glide
    static let settled = 0.25 // m: closer than this to the projection counts as arrived

    private static let mPerDeg = 111_320.0
    private static func cosLat(_ lat: Double) -> Double { max(cos(lat * .pi / 180), 0.01) }

    /// Metres east and north from `a` to `b`. Flat-earth is plenty at the scale of a few fixes.
    static func metres(_ a: LatLon, _ b: LatLon) -> (e: Double, n: Double) {
        ((b.lon - a.lon) * mPerDeg * cosLat(a.lat), (b.lat - a.lat) * mPerDeg)
    }

    static func offset(_ p: LatLon, e: Double, n: Double) -> LatLon {
        LatLon(lat: p.lat + n / mPerDeg, lon: p.lon + e / (mPerDeg * cosLat(p.lat)))
    }

    /// Smallest angle between two compass headings, 0-180.
    private static func angle(_ a: Double, _ b: Double) -> Double {
        abs(((a - b).truncatingRemainder(dividingBy: 360) + 540).truncatingRemainder(dividingBy: 360) - 180)
    }

    /// Velocity at `cur`, or nil when it doesn't show the person moving along a line. Direction is the phone's own
    /// course when it reported one (so even a first fix can be projected), else the bearing from `prev`. Speed is the
    /// reported one, else distance over time from `prev`. Slowing between two reported speeds becomes a deceleration,
    /// and a heading that is changing between fixes (a turn) shortens the projection to almost nothing.
    static func velocity(from prev: MotionFix?, to cur: MotionFix) -> Velocity? {
        let dt = prev.map { cur.at - $0.at } ?? 0
        let gapOk = dt > 0 && dt <= maxGap
        var e = 0.0, n = 0.0, d = 0.0
        if let prev, gapOk {
            (e, n) = metres(LatLon(lat: prev.lat, lon: prev.lon), LatLon(lat: cur.lat, lon: cur.lon))
            d = hypot(e, n)
            if d < max(minStep, cur.accuracy ?? 0) { d = 0 } // too short to say anything about direction
        }
        let speed = cur.speed.flatMap { $0 >= 0 ? $0 : nil } ?? (d > 0 ? d / dt : 0)
        guard speed >= minSpeed else { return nil }
        func valid(_ h: Double?) -> Double? { h.flatMap { $0 >= 0 && $0 < 360 ? $0 : nil } }
        var bearing: Double?
        if d > 0 {
            var b = (atan2(e, n) * 180 / .pi).truncatingRemainder(dividingBy: 360)
            if b < 0 { b += 360 }
            bearing = b
        }
        guard let heading = valid(cur.heading) ?? bearing else { return nil }
        // A turn: the phone's heading now is not where the last two fixes were heading, or it moved on from the last fix's.
        var turning = false
        if let h = valid(cur.heading) {
            if let bearing, angle(h, bearing) > turnDegrees { turning = true }
            if gapOk, let ph = valid(prev?.heading), angle(ph, h) > turnDegrees { turning = true }
        }
        var decel = 0.0
        if gapOk, let ps = prev?.speed, let cs = cur.speed, ps >= 0, ps - cs >= minSpeedDrop {
            decel = min(maxDecel, (ps - cs) / dt)
        }
        let rad = heading * .pi / 180
        let gap = gapOk ? dt : defaultGap
        return Velocity(east: sin(rad) * speed, north: cos(rad) * speed, speed: speed, heading: heading, decel: decel,
                        maxAhead: turning ? turnAhead : min(maxAhead, max(minAhead, gap * aheadFactor)))
    }

    /// Metres travelled `age` seconds after the fix (capped at the projection's length). Braking carries on at a
    /// constant deceleration and stops at zero speed; otherwise steady speed, easing to a stop over the last `ease`
    /// seconds so the marker slows into its hold rather than halting dead.
    static func travelled(_ v: Velocity, age: TimeInterval) -> Double {
        let t = min(max(age, 0), v.maxAhead)
        if v.decel > 0 {
            let ts = min(v.speed / v.decel, t)
            return v.speed * ts - v.decel * ts * ts / 2
        }
        let easeFor = min(ease, v.maxAhead / 3)
        let steady = v.maxAhead - easeFor
        if t <= steady { return v.speed * t }
        let u = t - steady
        return v.speed * (steady + u - u * u / (2 * easeFor))
    }

    /// Where `cur` has probably got to `age` seconds later, or `cur` itself if there is no velocity.
    static func project(_ cur: LatLon, _ v: Velocity?, age: TimeInterval) -> LatLon {
        guard let v else { return cur }
        let f = travelled(v, age: age) / v.speed
        return offset(cur, e: v.east * f, n: v.north * f)
    }
}

/// The displayed position of one member between fixes.
struct MotionTrack {
    private(set) var cur: MotionFix
    private var prev: MotionFix?
    private(set) var velocity: Velocity?
    private var frozen: Bool
    private(set) var disp: LatLon
    private var tick: TimeInterval? // when `disp` was last advanced

    init(_ fix: MotionFix, frozen: Bool) {
        cur = fix
        velocity = Motion.velocity(from: nil, to: fix)
        self.frozen = frozen
        disp = LatLon(lat: fix.lat, lon: fix.lon)
    }

    /// Record the member's latest fix. `frozen` (paused sharing) shows the last known spot with no projection.
    mutating func update(_ fix: MotionFix, frozen: Bool, now: TimeInterval) {
        self.frozen = frozen
        guard fix.at > cur.at else { return }
        prev = cur
        cur = fix
        velocity = Motion.velocity(from: prev, to: fix)
        tick = now // the loop may have been idle; glide from here, don't treat the pause as a lost frame
    }

    /// Where to draw the member now, and whether it is still moving (so the caller should keep animating).
    mutating func position(now: TimeInterval) -> (pos: LatLon, active: Bool) {
        let v = frozen ? nil : velocity
        let age = now - cur.at
        let target = Motion.project(LatLon(lat: cur.lat, lon: cur.lon), v, age: age)
        let dt = tick.map { now - $0 } ?? .infinity
        tick = now
        let (e, n) = Motion.metres(disp, target)
        let d = hypot(e, n)
        if dt > Motion.maxFrame || d > Motion.snap {
            disp = target
        } else if d > 0 {
            let k = 1 - exp(-dt / Motion.tau)
            disp = Motion.offset(disp, e: e * k, n: n * k)
        }
        let (re, rn) = Motion.metres(disp, target)
        let moving = v.map { age < $0.maxAhead } ?? false
        return (disp, moving || hypot(re, rn) > Motion.settled)
    }
}

/// Where each member marker is drawn. Call `advance` on a timer while `true` comes back; read `positions`.
@Observable @MainActor
final class MotionTracker {
    private(set) var positions: [String: LatLon] = [:]
    @ObservationIgnored private var tracks: [String: MotionTrack] = [:]

    /// Feed the latest member list and move every marker to where it should be at `now`. True while any is still moving.
    @discardableResult
    func advance(_ members: [Member], now: Date = Date()) -> Bool {
        let t = now.timeIntervalSince1970
        var out: [String: LatLon] = [:]
        var active = false
        for m in members {
            guard let l = m.location else { continue }
            var track = tracks[m.id] ?? MotionTrack(MotionFix(l), frozen: m.isPaused)
            track.update(MotionFix(l), frozen: m.isPaused, now: t)
            let p = track.position(now: t)
            tracks[m.id] = track
            out[m.id] = p.pos
            active = active || p.active
        }
        tracks = tracks.filter { out[$0.key] != nil }
        if out != positions { positions = out } // only a change re-renders the map
        return active
    }
}
