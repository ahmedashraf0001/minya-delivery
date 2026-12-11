pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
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

rootProject.name = "minya-delivery"

include(":app-customer")
include(":app-courier")
include(":core:domain")
include(":core:data")
include(":core:media")
include(":core:network")
include(":core:designsystem")
include(":core:map")
include(":feature:auth")
include(":feature:order")
include(":feature:courier")
