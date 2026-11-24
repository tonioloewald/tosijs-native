// The contract suite inside the Kotlin shell on Android (see bin/contract-shell.ts and
// bin/android-kotlin.ts): the launch step starts the app in contract mode and prints the
// report line it reads from logcat.
import { adb } from './android'
import { APK, buildKotlinApk, target } from './android-kotlin'
import { runShellContract } from './contract-shell'

let serial = ''
await runShellContract({
  name: 'android (kotlin)',
  build: async () => {
    buildKotlinApk()
    serial = await target()
    adb('-s', serial, 'install', '-r', APK)
  },
  get launch() {
    return ['bun', 'bin/android-kotlin.ts', 'report', serial]
  },
})
