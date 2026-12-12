import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

/**
 * Which Sayvox servers the app talks to. Defaults to staging; release builds pass
 * -Psayvox.apiBaseUrl=… -Psayvox.firebaseApiKey=… -Psayvox.webOrigin=… (.github/workflows/release.yml).
 * Local builds read the Firebase key from android/local.properties (never committed):
 * sayvox.firebaseApiKey=… (staging's FIREBASE_WEB_API_KEY GitHub variable).
 */
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

fun sayvox(name: String, fallback: String): String =
    (project.findProperty("sayvox.$name") as String?)?.takeIf { it.isNotBlank() }
        ?: localProps.getProperty("sayvox.$name")?.takeIf { it.isNotBlank() }
        ?: fallback

/** Release signing, written by CI from secrets (android/key.properties, never committed). */
val keyProps = Properties().apply {
    val f = rootProject.file("key.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "app.sayvox.mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "app.sayvox.mobile"
        // Android 8 and later, as the website says.
        minSdk = 26
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        buildConfigField(
            "String", "API_BASE_URL",
            "\"${sayvox("apiBaseUrl", "https://sayvox-staging-api-gyzp5icxkq-uw.a.run.app")}\"",
        )
        buildConfigField(
            "String", "FIREBASE_API_KEY",
            "\"${sayvox("firebaseApiKey", "")}\"",
        )
        buildConfigField(
            "String", "WEB_ORIGIN",
            "\"${sayvox("webOrigin", "https://sayvox-staging-web-264655228768.us-west1.run.app")}\"",
        )
    }

    signingConfigs {
        if (keyProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keyProps.getProperty("storeFile"))
                storePassword = keyProps.getProperty("storePassword")
                keyAlias = keyProps.getProperty("keyAlias")
                keyPassword = keyProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // CI signs with the release key; local release builds fall back to the debug key.
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    testImplementation("junit:junit:4.13.2")
    // Android's org.json is a stub in local unit tests.
    testImplementation("org.json:json:20250517")
}

flutter {
    source = "../.."
}
