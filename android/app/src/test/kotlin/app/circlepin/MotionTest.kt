package app.circlepin

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import kotlin.math.abs

class MotionTest {
    private val m = 111_320.0
    private val t0 = 1_000_000.0

    /** A fix [north] metres north of 45°N, [at] seconds after t0. */
    private fun fix(north: Double, at: Double, speed: Double? = null, accuracy: Double? = 8.0) =
        MotionFix(45 + north / m, -122.0, t0 + at, accuracy, speed)

    @Test fun velocityHeadingAndSpeedFromTwoFixes() {
        val v = Motion.velocity(fix(0.0, 0.0), fix(300.0, 20.0))!!
        assertEquals(15.0, v.speed, 0.01) // derived: 300 m in 20 s
        assertEquals(0.0, v.heading, 0.1) // due north
        assertEquals(25.0, v.maxAhead, 0.01) // 1.25 x the 20 s gap
        val east = Motion.velocity(
            MotionFix(45.0, -122.0, t0),
            MotionFix(45.0, -122.0 + 40 / (m * Math.cos(Math.toRadians(45.0))), t0 + 20),
        )!!
        assertEquals(90.0, east.heading, 0.1)
    }

    @Test fun reportedHeadingProjectsEvenAFirstFix() {
        val first = fix(0.0, 0.0, speed = 10.0).copy(heading = 90.0)
        val v = Motion.velocity(null, first)!!
        assertEquals(90.0, v.heading, 0.01)
        assertEquals(10.0, v.east, 0.01)
        assertEquals(0.0, v.north, 0.01)
        assertEquals(25.0, v.maxAhead, 0.01) // assumed 20 s between fixes
        // the phone's course beats the bearing between fixes, which lags in a turn
        val turned = fix(300.0, 20.0, speed = 15.0).copy(heading = 90.0)
        assertEquals(90.0, Motion.velocity(fix(0.0, 0.0), turned)!!.heading, 0.01)
        // no speed to go with the course, and nothing to derive one from: no velocity
        assertNull(Motion.velocity(null, fix(0.0, 0.0).copy(heading = 90.0)))
        // a first fix with a speed but no course can't be projected
        assertNull(Motion.velocity(null, fix(0.0, 0.0, speed = 10.0)))
        // a junk course is ignored in favour of the bearing
        assertEquals(0.0, Motion.velocity(fix(0.0, 0.0), fix(300.0, 20.0).copy(heading = 400.0))!!.heading, 0.1)
    }

    @Test fun reportedSpeedWinsOverDerived() {
        assertEquals(20.0, Motion.velocity(fix(0.0, 0.0), fix(300.0, 20.0, speed = 20.0))!!.speed, 0.01)
    }

    @Test fun noVelocityWhenStandingJitteringOrFarApart() {
        assertNull(Motion.velocity(fix(0.0, 0.0), fix(10.0, 10.0))) // under 15 m
        assertNull(Motion.velocity(fix(0.0, 0.0), fix(40.0, 10.0, accuracy = 60.0))) // inside its accuracy
        assertNull(Motion.velocity(fix(0.0, 0.0), fix(30.0, 60.0))) // 0.5 m/s: standing
        assertNull(Motion.velocity(fix(0.0, 0.0), fix(3000.0, 400.0))) // too long a gap
        assertNull(Motion.velocity(fix(0.0, 10.0), fix(300.0, 10.0))) // no time between them
    }

    @Test fun projectionStopsAtTheCap() {
        val v = Motion.velocity(fix(0.0, 0.0), fix(300.0, 20.0))!!
        val cur = LatLon(45 + 300 / m, -122.0)
        assertEquals(150.0, Motion.metres(cur, Motion.project(cur, v, 10.0)).second, 0.5)
        assertEquals(15.0 * 25, Motion.metres(cur, Motion.project(cur, v, 600.0)).second, 0.5)
        assertEquals(cur, Motion.project(cur, null, 10.0))
    }

    @Test fun markerNeverJumpsAsFixesArrive() {
        // Driving north at 15 m/s with a fix every 20 s, each arriving 3 s late.
        val track = MotionTrack(fix(0.0, 0.0), frozen = false)
        track.update(fix(300.0, 20.0), false, t0 + 20)
        var last: Double? = null
        var worst = 0.0
        var now = t0 + 26 // let the first glide finish
        while (now < t0 + 120) {
            val k = ((now - t0 - 3) / 20).toInt()
            if (k >= 2 && track.cur.at < t0 + k * 20) track.update(fix(300.0 * k, k * 20.0), false, now)
            val y = (track.position(now).first.lat - 45) * m
            last?.let { worst = maxOf(worst, abs(y - it)) }
            last = y
            now += 0.016
        }
        assertTrue("worst step $worst", worst < 0.5) // 15 m/s * 16 ms = 0.24 m a frame; a snap would be metres
    }

    @Test fun stopPullsMarkerBackSmoothlyThenSettles() {
        val track = MotionTrack(fix(0.0, 0.0), frozen = false)
        track.update(fix(300.0, 20.0), false, t0 + 20)
        var now = t0 + 20
        while (now < t0 + 38) { track.position(now); now += 0.016 }
        track.update(fix(302.0, 40.0, speed = 0.0), false, t0 + 40) // they stopped
        var p = track.position(t0 + 40)
        while (now < t0 + 48) { now += 0.016; p = track.position(now) }
        assertEquals(302.0, (p.first.lat - 45) * m, 0.5)
        assertFalse(p.second)
    }

    @Test fun pausedMemberIsNotProjected() {
        val track = MotionTrack(fix(0.0, 0.0), frozen = true)
        track.update(fix(300.0, 20.0), true, t0 + 20)
        assertEquals(300.0, (track.position(t0 + 30).first.lat - 45) * m, 0.5)
    }

    @Test fun oldOrRepeatedFixesAreIgnored() {
        val track = MotionTrack(fix(300.0, 20.0), frozen = false)
        track.update(fix(0.0, 0.0), false, t0 + 30)
        assertEquals(t0 + 20, track.cur.at, 1e-9)
        assertNull(track.velocity)
    }

    @Test fun trackerPublishesPositionsOnlyForLocatedMembers() {
        val loc = Loc(45.0, -122.0, 8.0, null, 0.5, Instant.ofEpochSecond(t0.toLong()))
        val a = Member("a", "A", Role.MEMBER, null, false, null, emptyList(), null, loc)
        val b = a.copy(id = "b", location = null)
        val tracker = MotionTracker()
        tracker.advance(listOf(a, b), Instant.ofEpochSecond(t0.toLong()))
        assertEquals(mapOf("a" to LatLon(45.0, -122.0)), tracker.positions)
    }
}
