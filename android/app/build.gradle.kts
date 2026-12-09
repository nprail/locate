plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.hearthlocate"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.hearthlocate"
        minSdk = 26
        targetSdk = 35
        // CI sets these from the release tag and run number; local builds use the defaults.
        versionCode = System.getenv("HEARTH_VERSION_CODE")?.toIntOrNull() ?: 1
        versionName = System.getenv("HEARTH_VERSION_NAME") ?: "0.1.0"
    }

    // Release signing comes from the environment, so no key or password lives in the repo. Without it,
    // assembleRelease still works but produces an unsigned APK. See android/README.md.
    val keystore = System.getenv("HEARTH_KEYSTORE")
    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("HEARTH_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("HEARTH_KEY_ALIAS")
                keyPassword = System.getenv("HEARTH_KEY_PASSWORD")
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
    buildFeatures { compose = true }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.10.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")   // HTTP + WebSocket
    implementation("org.maplibre.gl:android-sdk:13.8.0")   // vector map (OpenFreeMap by default); no analytics
    implementation("com.journeyapps:zxing-android-embedded:4.3.0") // invite QR scanner: camera + ZXing, no Play Services

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
