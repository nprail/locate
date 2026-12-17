plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.circlepin"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.circlepin"
        minSdk = 26
        targetSdk = 35
        // CI sets these from the release tag and run number; local builds use the defaults.
        versionCode = System.getenv("CIRCLEPIN_VERSION_CODE")?.toIntOrNull() ?: 1
        versionName = System.getenv("CIRCLEPIN_VERSION_NAME") ?: "0.1.0"
    }

    // Push (FCM). Supplied by the environment like signing, so no Firebase project is baked into the repo. Leave
    // them unset and the app builds without push, using its live connection for alerts. See android/README.md.
    defaultConfig {
        for ((field, env) in listOf(
            "FIREBASE_PROJECT_ID" to "CIRCLEPIN_FIREBASE_PROJECT_ID",
            "FIREBASE_APP_ID" to "CIRCLEPIN_FIREBASE_APP_ID",
            "FIREBASE_API_KEY" to "CIRCLEPIN_FIREBASE_API_KEY",
            "FIREBASE_SENDER_ID" to "CIRCLEPIN_FIREBASE_SENDER_ID",
        )) buildConfigField("String", field, "\"${System.getenv(env) ?: ""}\"")
        // Beta channel: URL of the beta.json that android.yml publishes on every push to main. Unset (Play builds,
        // local builds) and the in-app updater is off.
        buildConfigField("String", "UPDATE_URL", "\"${System.getenv("CIRCLEPIN_UPDATE_URL") ?: ""}\"")
    }

    // Release signing comes from the environment, so no key or password lives in the repo. Without it,
    // assembleRelease still works but produces an unsigned APK. See android/README.md.
    val keystore = System.getenv("CIRCLEPIN_KEYSTORE")
    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("CIRCLEPIN_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CIRCLEPIN_KEY_ALIAS")
                keyPassword = System.getenv("CIRCLEPIN_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // Lets you point a debug build at http://10.0.2.2:8080 or a LAN address.
            manifestPlaceholders["cleartext"] = "true"
        }
        release {
            manifestPlaceholders["cleartext"] = "false"
            isMinifyEnabled = false
            if (keystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
    buildFeatures { compose = true; buildConfig = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.06.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")   // HTTP + WebSocket
    implementation("org.maplibre.gl:android-sdk:13.8.0")   // vector map (OpenFreeMap by default); no analytics
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")       // FCM only: no analytics, no google-services plugin
    implementation("com.journeyapps:zxing-android-embedded:4.3.0") // invite QR scanner: camera + ZXing, no Play Services

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
