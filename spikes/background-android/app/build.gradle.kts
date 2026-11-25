// Three flavours of one app, so each library's cost is a difference between two APKs:
//   plain  : the platform only (JobScheduler, android.media.session.MediaSession)
//   wm     : plain + androidx.work (a PeriodicWorkRequest that does what the job does)
//   media3 : plain + androidx.media3 session (a MediaSessionService around a stub player)
// `-Pspike.bare=true` drops the web build's audio file from the assets, for size runs.
plugins {
    id("com.android.application")
}

val web = file("../web")

android {
    namespace = "net.tosijs.spike.background"
    compileSdk = 36

    defaultConfig {
        applicationId = "net.tosijs.spike.background"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "0.0.1"
    }
    flavorDimensions += "lib"
    productFlavors {
        create("plain") { dimension = "lib" }
        create("wm") { dimension = "lib" }
        create("media3") { dimension = "lib" }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets["main"].apply {
        assets.directories.add(web.path)
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    "wmImplementation"("androidx.work:work-runtime:2.12.0")
    // CallbackToFutureAdapter, for a ListenableWorker: work-runtime ships it but does not export it.
    "wmImplementation"("androidx.concurrent:concurrent-futures:1.2.0")
    "media3Implementation"("androidx.media3:media3-session:1.11.1")
}
