package app.circlepin

import org.junit.Assert.assertEquals
import org.junit.Test

class UpdaterTest {
    @Test fun parsesBetaManifest() {
        val r = Release.parse("""{"versionCode":29512345,"versionName":"0.1.0-abc1234","apk":"https://x/a.apk","sha256":"ff","notes":"Fix map"}""")
        assertEquals(29512345L, r.versionCode)
        assertEquals("0.1.0-abc1234", r.versionName)
        assertEquals("https://x/a.apk", r.apkUrl)
        assertEquals("Fix map", r.notes)
    }
}
