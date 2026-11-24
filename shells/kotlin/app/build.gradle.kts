// One app, generated from what the build is given:
//
//   -Ptosijs.appId=…  -Ptosijs.appName=…  -Ptosijs.version=…  -Ptosijs.versionCode=…
//   -Ptosijs.web=<the web build, with tosijs-native.config.json beside index.html>
//
// bin/android-kotlin.ts is the one place those values are written down. The web build's
// config decides what the manifest opens: backup is on only when it declares `cloudSaves`.
import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
}

fun given(name: String): String =
    providers.gradleProperty("tosijs.$name").orNull
        ?: error("tosijs-native: missing -Ptosijs.$name (build with `bun run android:kotlin`)")

val web = file(given("web"))
val configFile = web.resolve("tosijs-native.config.json")
val declared: Map<*, *> =
    if (configFile.exists()) (JsonSlurper().parse(configFile) as? Map<*, *>)?.get("capabilities") as? Map<*, *> ?: emptyMap<Any, Any>()
    else emptyMap<Any, Any>()
val cloudSaves = declared["cloudSaves"] != null

android {
    namespace = "net.tosijs.shell"
    compileSdk = 36

    defaultConfig {
        applicationId = given("appId")
        minSdk = 24
        targetSdk = 36
        versionCode = given("versionCode").toInt()
        versionName = given("version")
        manifestPlaceholders["appName"] = given("appName")
        // Closed by default: nothing leaves the device unless the app asked for cloud saves,
        // and then only the save file does (res/xml/saves_*.xml).
        manifestPlaceholders["allowBackup"] = cloudSaves.toString()
        manifestPlaceholders["extractionRules"] = if (cloudSaves) "@xml/saves_extraction" else "@xml/nothing_extraction"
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
        // The launcher icons `bun run icons` makes for Android (adaptive, from the layers).
        res.srcDir("../../tauri/icons/android")
        // The web build, served from assets/web (the `webAssets` task below).
        assets.srcDir(layout.buildDirectory.dir("web-assets"))
    }
}

val webAssets = tasks.register<Sync>("webAssets") {
    from(web)
    into(layout.buildDirectory.dir("web-assets/web"))
}
tasks.named("preBuild") { dependsOn(webAssets) }

dependencies {
    // addWebMessageListener and addDocumentStartJavaScript (the bridge), and through it
    // androidx.core's FileProvider (sharing a file).
    implementation("androidx.webkit:webkit:1.14.0")
}
