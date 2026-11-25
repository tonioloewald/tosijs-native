#!/bin/sh
# Builds the spike: ./build.sh assemblePlainDebug  (or assembleWmDebug, assembleRelease, ...)
# Nothing is written into the repo: the project, its build directory and the project cache
# are all under the scratch directory. Gradle's user home (~/.gradle) is shared, as the
# repo's own builds share it.
S="$(cd "$(dirname "$0")" && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 17+)}"
exec "$S/spike/gradlew" --project-dir "$S/spike" --project-cache-dir "$S/gradle-project-cache" "$@"
