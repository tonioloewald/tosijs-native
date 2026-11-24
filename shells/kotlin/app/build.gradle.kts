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

// What the manifest asks for: only what a declared capability needs. `required="false"`
// keeps the app installable on a device without the hardware, where it answers `unavailable`.
val manifestLines = buildList {
    fun permission(name: String) = add("<uses-permission android:name=\"android.permission.$name\" />")
    fun optional(feature: String) = add("<uses-feature android:name=\"android.hardware.$feature\" android:required=\"false\" />")
    if (declared["notifications"] != null) {
        permission("POST_NOTIFICATIONS")
        permission("RECEIVE_BOOT_COMPLETED") // to arm the alarms again after a reboot
    }
    if (declared["camera"] != null) {
        permission("CAMERA")
        optional("camera")
    }
    if (declared["microphone"] != null) {
        permission("RECORD_AUDIO")
        permission("MODIFY_AUDIO_SETTINGS") // the web view needs it to capture audio
        optional("microphone")
    }
}.joinToString("\n") { "    $it" }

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
        // The receiver behind notifications exists only where they are declared.
        manifestPlaceholders["notifications"] = (declared["notifications"] != null).toString()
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
        res.directories.add("../../tauri/icons/android")
        // The web build is the APK's assets, as it stands: no copy step.
        assets.directories.add(web.path)
    }
}

// The manifest, written from the template with the permissions this app's config calls for.
val manifestTemplate = file("src/main/AndroidManifest.xml")
val manifestFile = layout.buildDirectory.file("shell-manifest/AndroidManifest.xml")
val shellManifest = tasks.register("shellManifest") {
    val template = manifestTemplate
    val output = manifestFile
    val lines = manifestLines
    inputs.file(template)
    inputs.property("lines", lines)
    outputs.file(output)
    doLast {
        output.get().asFile.writeText(template.readText().replace("    <!-- PERMISSIONS -->", lines))
    }
}
android.sourceSets["main"].manifest.srcFile(manifestFile.get().asFile)
tasks.named("preBuild") { dependsOn(shellManifest) }

dependencies {
    // addWebMessageListener and addDocumentStartJavaScript (the bridge), and through it
    // androidx.core's FileProvider (sharing a file).
    implementation("androidx.webkit:webkit:1.14.0")
}
