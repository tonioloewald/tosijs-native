// The Kotlin shell for Android: one activity around the system WebView. Built by
// bin/android-kotlin.ts, which passes the app's id, name and version (see app/build.gradle.kts).
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "tosijs-native-kotlin"
include(":app")
