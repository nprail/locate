package app.circlepin

import java.time.Instant
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

// Smooth member markers between location fixes.
//
// Fixes arrive every 10-30 s while someone is moving, so a marker that jumps to each one leaps along the road.
// From the phone's reported heading and speed (or, failing that, the last two fixes) we infer a velocity, project the person ahead along it until the next fix is
// due, and glide the marker toward that projection instead of snapping. A fix that disagrees with the projection
// (a turn, a stop) pulls the marker over in about two seconds rather than teleporting it.
//
// Display only: nothing here is uploaded or stored. The web app (motion.ts) and iOS (Motion.swift) implement the
// same algorithm with the same constants.

data class LatLon(val lat: Double, val lon: Double)

/** `at` is seconds since 1970; `speed` is m/s. */
data class MotionFix(val lat: Double, val lon: Double, val at: Double, val accuracy: Double? = null, val speed: Double? = null, val heading: Double? = null) {
    constructor(l: Loc) : this(l.lat, l.lon, l.at.epochSecond + l.at.nano / 1e9, l.accuracy, l.speed, l.heading)
}

/** `heading` is degrees clockwise from north; `decel` m/s2 (0 = steady); `maxAhead` is how far past the last fix (seconds) to project. */
data class Velocity(val east: Double, val north: Double, val speed: Double, val heading: Double, val decel: Double, val maxAhead: Double)

object Motion {
    const val MIN_SPEED = 1.0 // m/s: slower than a stroll is standing still
    const val MIN_STEP = 15.0 // m: fixes closer than this (or than their accuracy) say nothing about direction
    const val DEFAULT_GAP = 20.0 // s: assumed time between fixes when there is no earlier one to measure
    const val MAX_GAP = 180.0 // s: fixes further apart than this can't give a velocity (same cutoff as trips)
    const val MIN_AHEAD = 8.0 // s: always project at least this far...
    const val MAX_AHEAD = 30.0 // s: ...and never further than this
    const val AHEAD_FACTOR = 1.25 // project up to 1.25x the gap between the last two fixes: the next one is due by then
    const val EASE = 3.0 // s: the last stretch of the projection slows to a stop instead of halting dead
    const val MAX_DECEL = 6.0 // m/s2: braking harder than this is never extrapolated
    const val MIN_SPEED_DROP = 1.0 // m/s: slower than the last fix by this much counts as braking
    const val TURN_DEGREES = 30.0 // heading changing by more than this between fixes means a turn
    const val TURN_AHEAD = 2.0 // s: ...and nothing is projected through it
    const val TAU = 0.8 // s: the marker closes ~63% of its distance to the projection each TAU
    const val SNAP = 2000.0 // m: further away than this, jump rather than glide
    const val MAX_FRAME = 2.0 // s: no frames for this long (app in background), jump rather than glide
    const val SETTLED = 0.25 // m: closer than this to the projection counts as arrived

    private const val M_PER_DEG = 111_320.0
    private fun cosLat(lat: Double) = max(cos(Math.toRadians(lat)), 0.01)

    /** Metres east and north from [a] to [b]. Flat-earth is plenty at the scale of a few fixes. */
    fun metres(a: LatLon, b: LatLon) = Pair((b.lon - a.lon) * M_PER_DEG * cosLat(a.lat), (b.lat - a.lat) * M_PER_DEG)

    fun offset(p: LatLon, e: Double, n: Double) = LatLon(p.lat + n / M_PER_DEG, p.lon + e / (M_PER_DEG * cosLat(p.lat)))

    /** Smallest angle between two compass headings, 0-180. */
    private fun angle(a: Double, b: Double) = abs(((a - b) % 360 + 540) % 360 - 180)

    /**
     * Velocity at [cur], or null when it doesn't show the person moving along a line. Direction is the phone's own
     * course when it reported one (so even a first fix can be projected), else the bearing from [prev]. Speed is the
     * reported one, else distance over time from [prev]. Slowing between two reported speeds becomes a deceleration,
     * and a heading that is changing between fixes (a turn) shortens the projection to almost nothing.
     */
    fun velocity(prev: MotionFix?, cur: MotionFix): Velocity? {
        val dt = if (prev != null) cur.at - prev.at else 0.0
        val gapOk = dt > 0 && dt <= MAX_GAP
        var e = 0.0
        var n = 0.0
        var d = 0.0
        if (prev != null && gapOk) {
            val m = metres(LatLon(prev.lat, prev.lon), LatLon(cur.lat, cur.lon))
            e = m.first; n = m.second
            d = hypot(e, n)
            if (d < max(MIN_STEP, cur.accuracy ?: 0.0)) d = 0.0 // too short to say anything about direction
        }
        val speed = cur.speed?.takeIf { it >= 0 } ?: if (d > 0) d / dt else 0.0
        if (speed < MIN_SPEED) return null
        fun valid(h: Double?) = h?.takeIf { it >= 0 && it < 360 }
        val bearing = if (d > 0) (Math.toDegrees(atan2(e, n)) % 360 + 360) % 360 else null
        val reported = valid(cur.heading)
        val heading = reported ?: bearing ?: return null
        // A turn: the phone's heading now is not where the last two fixes were heading, or it moved on from the last fix's.
        var turning = false
        if (reported != null) {
            if (bearing != null && angle(reported, bearing) > TURN_DEGREES) turning = true
            val before = valid(prev?.heading)
            if (gapOk && before != null && angle(before, reported) > TURN_DEGREES) turning = true
        }
        var decel = 0.0
        val ps = prev?.speed
        val cs = cur.speed
        if (gapOk && ps != null && cs != null && ps >= 0 && ps - cs >= MIN_SPEED_DROP) decel = min(MAX_DECEL, (ps - cs) / dt)
        val rad = Math.toRadians(heading)
        val gap = if (gapOk) dt else DEFAULT_GAP
        return Velocity(
            sin(rad) * speed, cos(rad) * speed, speed, heading, decel,
            if (turning) TURN_AHEAD else min(MAX_AHEAD, max(MIN_AHEAD, gap * AHEAD_FACTOR)),
        )
    }

    /**
     * Metres travelled [age] seconds after the fix (capped at the projection's length). Braking carries on at a
     * constant deceleration and stops at zero speed; otherwise steady speed, easing to a stop over the last [EASE]
     * seconds so the marker slows into its hold rather than halting dead.
     */
    fun travelled(v: Velocity, age: Double): Double {
        val t = min(max(age, 0.0), v.maxAhead)
        if (v.decel > 0) {
            val ts = min(v.speed / v.decel, t)
            return v.speed * ts - v.decel * ts * ts / 2
        }
        val easeFor = min(EASE, v.maxAhead / 3)
        val steady = v.maxAhead - easeFor
        if (t <= steady) return v.speed * t
        val u = t - steady
        return v.speed * (steady + u - u * u / (2 * easeFor))
    }

    /** Where [cur] has probably got to [age] seconds later, or [cur] itself if there is no velocity. */
    fun project(cur: LatLon, v: Velocity?, age: Double): LatLon {
        if (v == null) return cur
        val f = travelled(v, age) / v.speed
        return offset(cur, v.east * f, v.north * f)
    }
}

/** The displayed position of one member between fixes. */
class MotionTrack(fix: MotionFix, private var frozen: Boolean) {
    var cur = fix; private set
    private var prev: MotionFix? = null
    var velocity: Velocity? = Motion.velocity(null, fix); private set
    private var disp = LatLon(fix.lat, fix.lon)
    private var tick: Double? = null // when [disp] was last advanced

    /** Record the member's latest fix. [frozen] (paused sharing) shows the last known spot with no projection. */
    fun update(fix: MotionFix, frozen: Boolean, now: Double) {
        this.frozen = frozen
        if (fix.at <= cur.at) return
        prev = cur
        cur = fix
        velocity = Motion.velocity(prev, fix)
        tick = now // the loop may have been idle; glide from here, don't treat the pause as a lost frame
    }

    /** Where to draw the member now, and whether it is still moving (so the caller should keep animating). */
    fun position(now: Double): Pair<LatLon, Boolean> {
        val v = if (frozen) null else velocity
        val age = now - cur.at
        val target = Motion.project(LatLon(cur.lat, cur.lon), v, age)
        val dt = tick?.let { now - it } ?: Double.POSITIVE_INFINITY
        tick = now
        val (e, n) = Motion.metres(disp, target)
        val d = hypot(e, n)
        if (dt > Motion.MAX_FRAME || d > Motion.SNAP) {
            disp = target
        } else if (d > 0) {
            val k = 1 - exp(-dt / Motion.TAU)
            disp = Motion.offset(disp, e * k, n * k)
        }
        val (re, rn) = Motion.metres(disp, target)
        val moving = v != null && age < v.maxAhead
        return disp to (moving || hypot(re, rn) > Motion.SETTLED)
    }
}

/** Where each member marker is drawn. Call [advance] on a timer while it returns true; read [positions]. */
class MotionTracker {
    var positions: Map<String, LatLon> = emptyMap(); private set
    private val tracks = HashMap<String, MotionTrack>()

    /** Feed the latest member list and move every marker to where it should be at [now]. True while any is still moving. */
    fun advance(members: List<Member>, now: Instant = Instant.now()): Boolean {
        val t = now.epochSecond + now.nano / 1e9
        val out = HashMap<String, LatLon>()
        var active = false
        for (m in members) {
            val l = m.location ?: continue
            val fix = MotionFix(l)
            val track = tracks.getOrPut(m.id) { MotionTrack(fix, m.isPaused) }
            track.update(fix, m.isPaused, t)
            val (pos, moving) = track.position(t)
            out[m.id] = pos
            active = active || moving
        }
        tracks.keys.retainAll(out.keys)
        positions = out
        return active
    }
}
