// The background spike: the Kotlin shell's build, cut down to one activity, one job service
// and one playback service. Built with the wrapper copied from shells/kotlin.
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
rootProject.name = "spike-background"
include(":app")
