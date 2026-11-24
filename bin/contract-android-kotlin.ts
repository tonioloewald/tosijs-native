// The contract suite inside the Kotlin shell on Android (see bin/contract-shell.ts and
// bin/android-kotlin.ts): the launch step starts the app in contract mode and prints the
// report line it reads from logcat.
import { adb } from './android'
import { APK, APP, buildKotlinApk, target } from './android-kotlin'
import { runShellContract } from './contract-shell'

const NOTIFY = 'android.permission.POST_NOTIFICATIONS'
let serial = ''
await runShellContract({
  name: 'android (kotlin)',
  build: async () => {
    buildKotlinApk()
    serial = await target()
    adb('-s', serial, 'install', '-r', APK)
    // Nobody is there to answer the dialog, so the run is allowed notifications beforehand
    // and can schedule. Android 13 and later: before that there is no such permission.
    try {
      adb('-s', serial, 'shell', 'pm', 'grant', APP.id, NOTIFY)
    } catch (e) {
      console.log(`not granted ${NOTIFY}: ${(e as Error).message.trim()}`)
    }
  },
  get launch() {
    return ['bun', 'bin/android-kotlin.ts', 'report', serial]
  },
})
