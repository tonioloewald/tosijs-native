// The Android Gradle Plugin compiles Kotlin itself (built-in Kotlin, AGP 9), so this is the
// only plugin.
plugins {
    id("com.android.application") version "9.3.1" apply false
}

// Built in the app's own work folder, so this package is only read.
providers.gradleProperty("tosijs.buildDir").orNull?.let { layout.buildDirectory.set(file(it).resolve("root")) }
