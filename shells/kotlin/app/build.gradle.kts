// One app, generated from what the build is given:
//
//   -Ptosijs.appId=…  -Ptosijs.appName=…  -Ptosijs.shortName=…
//   -Ptosijs.version=…  -Ptosijs.versionCode=…
//   -Ptosijs.web=<the web build, with tosijs-native.config.json beside index.html>
//   -Ptosijs.icons=<the launcher icons, as Android resources (mipmap-*)>
//   -Ptosijs.launch=<the launch screen: its colour, the theme, its image (bin/launch.ts)>
//   -Ptosijs.orientation=any|portrait|landscape
//   -Ptosijs.buildDir=<where to build: the app's own work folder, not this package>
//
// bin/android-kotlin.ts passes them from the app's config (bin/app.ts), and nothing about
// an app is written here. The web build's config decides what the manifest opens: backup
// is on only when it declares `cloudSaves` or `deviceBackup`.
//
// A release build is signed with a keystore when one is named (-Ptosijs.keystore=<file>
// -Ptosijs.keyAlias=<alias>, the passwords in TOSIJS_KEYSTORE_PASSWORD and
// TOSIJS_KEY_PASSWORD). Without one it is signed with the debug key, so that it installs
// on a test device: a store refuses that signature.
import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
}

fun given(name: String): String =
    providers.gradleProperty("tosijs.$name").orNull
        ?: error("tosijs-native: missing -Ptosijs.$name (build with `bun run android`)")

fun optional(name: String): String? = providers.gradleProperty("tosijs.$name").orNull

layout.buildDirectory.set(file(given("buildDir")).resolve("app"))

val web = file(given("web"))
// Read through Gradle, whose configuration cache then knows that this build depends on it. Read as any
// file, it was not looked at again by a build given the same version and build number: what an app's
// config no longer declared stayed in its manifest, and what it now did was missing (#6198).
val config: Map<*, *> =
    providers.fileContents(layout.projectDirectory.file(web.resolve("tosijs-native.config.json").path)).asText.orNull
        ?.let { JsonSlurper().parseText(it) as? Map<*, *> } ?: emptyMap<Any, Any>()
val declared: Map<*, *> = config["capabilities"] as? Map<*, *> ?: emptyMap<Any, Any>()
val cloudSaves = declared["cloudSaves"] != null
// The app's own data (the save file, its files and its settings) in the device's own backup, as iOS's
// backups keep it. cloudSaves alone backs up the save file only.
val deviceBackup = declared["deviceBackup"] != null
// The one place backup is decided: the shell reads it back from the manifest's allowBackup flag.
val backedUp = cloudSaves || deviceBackup
val reviews = declared["reviews"] != null
// Google Play Billing, in an app whose config names products (the bundled config's `products`, ids
// only): its library and the billing permission it brings are in no other APK (src/billing,
// src/nobilling; #4980).
val billing = (config["products"] as? List<*>)?.isNotEmpty() == true

// What the manifest asks for: only what a declared capability needs. `required="false"`
// keeps the app installable on a device without the hardware, where it answers `unavailable`.
val declaresTasks = declared["tasks"] != null
val declaresAudio = declared["backgroundAudio"] != null
// Location, as shellConfig writes it: { reason, background, approximate }.
val location = declared["location"] as? Map<*, *>
val locationBackground = location?.get("background") == true
val manifestLines = buildSet {
    fun permission(name: String) = add("<uses-permission android:name=\"android.permission.$name\" />")
    fun optional(feature: String) = add("<uses-feature android:name=\"android.hardware.$feature\" android:required=\"false\" />")
    // The page is served from the APK in-process, so only an app that declares somewhere to
    // reach is given the network at all.
    // Billing's library asks for it too, only for the usage reports it sends Google (the manifest's
    // WHEN billing block takes their sender out), so it is refused here: an app that sells and
    // declares no network has none, as any other. ACCESS_NETWORK_STATE stays: the library's
    // purchases check the connection.
    if (declared["network"] != null) permission("INTERNET")
    else if (billing) add("<uses-permission android:name=\"android.permission.INTERNET\" tools:node=\"remove\" />")
    // To see whether the Play Store is here, which the review card needs.
    if (reviews) add("<queries><package android:name=\"com.android.vending\" /></queries>")
    if (declared["notifications"] != null) {
        permission("POST_NOTIFICATIONS")
        permission("RECEIVE_BOOT_COMPLETED") // to arm the alarms again after a reboot
    }
    if (declaresAudio) {
        permission("FOREGROUND_SERVICE")
        permission("FOREGROUND_SERVICE_MEDIA_PLAYBACK")
        permission("POST_NOTIFICATIONS") // the media notification, on Android 13 and later
        // The shell's player keeps the CPU (and a stream's Wi-Fi) awake while it plays with the
        // screen off (Playback.kt). A normal permission: nothing is asked.
        permission("WAKE_LOCK")
    }
    if (declaresTasks) {
        permission("RECEIVE_BOOT_COMPLETED") // the job is kept across a reboot
        permission("ACCESS_NETWORK_STATE") // a run that needs the network waits for one
    }
    if (location != null) {
        permission("ACCESS_COARSE_LOCATION")
        // Precise location only for an app that does not say approximate.
        if (location["approximate"] != true) permission("ACCESS_FINE_LOCATION")
        optional("location")
        optional("location.gps")
        optional("location.network")
    }
    if (locationBackground) {
        permission("FOREGROUND_SERVICE")
        permission("FOREGROUND_SERVICE_LOCATION")
        permission("POST_NOTIFICATIONS") // the service's notification, on Android 13 and later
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

/*
  App Links (appLinks: { domains, paths }): links to the app's own site open the app, verified
  against the site's /.well-known/assetlinks.json (src/config.tjs, assetLinks), which names the
  app and its signing certificate. One filter on the main activity, https, each domain a host;
  each path claims itself and what is below it, as allowedAppLink has it (`/play` claims `/play`
  and `/play/7`, not `/player`; `/` claims the whole site). The shell checks every link again
  (allowedAppLink in Shell.kt). Nothing for an app that does not declare appLinks.
*/
val appLinks = declared["appLinks"] as? Map<*, *>
fun xmlValue(text: String) = text.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;")
val appLinkFilter = if (appLinks == null) "" else buildList {
    add("<intent-filter android:autoVerify=\"true\">")
    add("    <action android:name=\"android.intent.action.VIEW\" />")
    add("    <category android:name=\"android.intent.category.DEFAULT\" />")
    add("    <category android:name=\"android.intent.category.BROWSABLE\" />")
    add("    <data android:scheme=\"https\" />")
    for (domain in (appLinks["domains"] as? List<*>).orEmpty()) add("    <data android:host=\"${xmlValue(domain.toString())}\" />")
    for (path in (appLinks["paths"] as? List<*>).orEmpty().map { it.toString() }) {
        if (path == "/") add("    <data android:pathPrefix=\"/\" />")
        else {
            add("    <data android:path=\"${xmlValue(path)}\" />")
            add("    <data android:pathPrefix=\"${xmlValue("$path/")}\" />")
        }
    }
    add("</intent-filter>")
}.joinToString("\n") { "            $it" }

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
        // The name under the launcher icon, where the full name is too long.
        manifestPlaceholders["shortName"] = given("shortName")
        // How the phone may be held. `user…` keeps to the player's rotation lock and allows
        // the half turn. Android 16 ignores it on screens 600 dp and wider, for apps that are
        // not games (spikes/location-android.md).
        manifestPlaceholders["screenOrientation"] = when (given("orientation")) {
            "portrait" -> "userPortrait"
            "landscape" -> "userLandscape"
            else -> "unspecified"
        }
        // Closed by default: nothing leaves the device unless the app asked for cloud saves or
        // the device's backup, and then only the save file does (res/xml/saves_*.xml).
        manifestPlaceholders["allowBackup"] = backedUp.toString()
        manifestPlaceholders["extractionRules"] = when {
            deviceBackup -> "@xml/device_extraction"
            cloudSaves -> "@xml/saves_extraction"
            else -> "@xml/nothing_extraction"
        }
        manifestPlaceholders["backupContent"] = if (deviceBackup) "@xml/device_backup" else "@xml/saves_backup"
        // Plain-HTTP audio and video (cleartextMedia): cleartext only then. The page stays held by
        // its content policy (http: for media alone), the shell by allowedMediaLink.
        manifestPlaceholders["cleartextMedia"] = (declared["cleartextMedia"] == true).toString()
    }
    val keystore = optional("keystore")
    if (keystore != null) {
        signingConfigs.create("store") {
            storeFile = file(keystore)
            storePassword = providers.environmentVariable("TOSIJS_KEYSTORE_PASSWORD").orNull
            keyAlias = given("keyAlias")
            keyPassword = providers.environmentVariable("TOSIJS_KEY_PASSWORD").orNull
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.getByName(if (keystore != null) "store" else "debug")
        }
    }
    // The web build goes in whole. The packager's own rule leaves out every folder whose name
    // starts with `_` and every file whose name starts with `.`, which a web build may well
    // have (`_app/`, `_astro/`): a page would then get a 404 for its own files.
    androidResources {
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:!CVS:!thumbs.db:!picasa.ini:!*~"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets["main"].apply {
        // The app's launcher icons (adaptive: bin/icons.ts).
        res.directories.add(given("icons"))
        // The launch screen: the theme, its colour and its image (bin/launch.ts).
        res.directories.add(given("launch"))
        // The web build is the APK's assets, as it stands: no copy step.
        assets.directories.add(web.path)
        // Play's review card, or nothing, as the config says (src/reviews, src/noreviews).
        kotlin.directories.add(if (reviews) "src/reviews/java" else "src/noreviews/java")
        // Google Play Billing, or no store, as the config's products say (src/billing, src/nobilling).
        kotlin.directories.add(if (billing) "src/billing/java" else "src/nobilling/java")
    }
    if (billing) sourceSets["test"].kotlin.directories.add("src/testBilling/java")
}

// The components each exist only in an app whose config declares what they serve: left out
// otherwise, not listed disabled, since Play's review asks about every foreground service type
// a manifest names (#4743). The template marks each between WHEN and END.
val components = mapOf(
    // The App info gear that opens the app's settings.
    "settings" to (declared["settings"] != null),
    // The service that keeps audio the player started playing on.
    "backgroundAudio" to declaresAudio,
    // The one that keeps a route the player started recording.
    "locationBackground" to locationBackground,
    // The job that runs the app's task.
    "tasks" to declaresTasks,
    // The receiver behind notifications.
    "notifications" to (declared["notifications"] != null),
    // Google Play Billing's reports to Google: taken out.
    "billing" to billing,
)

// The manifest, written from the template with the permissions and components this app's
// config calls for.
val manifestTemplate = file("src/main/AndroidManifest.xml")
val manifestFile = layout.buildDirectory.file("shell-manifest/AndroidManifest.xml")
val shellManifest = tasks.register("shellManifest") {
    val template = manifestTemplate
    val output = manifestFile
    val lines = manifestLines
    val links = appLinkFilter
    val wanted = components
    inputs.file(template)
    inputs.property("lines", lines)
    inputs.property("appLinks", links)
    inputs.property("components", wanted)
    outputs.file(output)
    doLast {
        var text = template.readText()
            .replace("    <!-- PERMISSIONS -->", lines)
            .replace("            <!-- APP LINKS -->", links)
        for ((name, kept) in wanted) {
            val block = Regex("\\n *<!-- WHEN $name -->\\n(.*?)\\n *<!-- END $name -->", RegexOption.DOT_MATCHES_ALL)
            check(block.containsMatchIn(text)) { "the manifest template has no WHEN $name block" }
            text = block.replace(text) { if (kept) "\n" + it.groupValues[1] else "" }
        }
        check(!text.contains("<!-- WHEN ")) { "the manifest template has a WHEN block the build does not know" }
        output.get().asFile.writeText(text)
    }
}
android.sourceSets["main"].manifest.srcFile(manifestFile.get().asFile)
tasks.named("preBuild") { dependsOn(shellManifest) }

dependencies {
    // addWebMessageListener and addDocumentStartJavaScript (the bridge), and through it
    // androidx.core's FileProvider (sharing a file).
    implementation("androidx.webkit:webkit:1.14.0")
    // Only in an app that declares reviews.
    if (reviews) implementation("com.google.android.play:review:2.0.2")
    // Only in an app that names products: Play Billing Library 8, which Play requires of new apps
    // and updates from 31 August 2026.
    if (billing) implementation("com.android.billingclient:billing:8.0.0")
    // The purchase rules, with no device (bun run test:android).
    testImplementation("junit:junit:4.13.2")
}
