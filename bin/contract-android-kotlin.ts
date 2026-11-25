// The contract suite inside the Kotlin shell on Android (see bin/contract-shell.ts and
// bin/android-kotlin.ts): the launch step starts the app in contract mode and prints the
// report line it reads from logcat.
import { adb } from './android'
import { buildKotlinApk, target } from './android-kotlin'
import { runShellContract } from './contract-shell'

const NOTIFY = 'android.permission.POST_NOTIFICATIONS'
let serial = ''
await runShellContract({
  name: 'android (kotlin)',
  build: async (hello) => {
    const apk = await buildKotlinApk(hello, { debug: true })
    serial = await target()
    adb('-s', serial, 'install', '-r', apk)
    // Nobody is there to answer the dialog, so the run is allowed notifications beforehand
    // and can schedule. Android 13 and later: before that there is no such permission.
    try {
      adb('-s', serial, 'shell', 'pm', 'grant', hello.androidId, NOTIFY)
    } catch (e) {
      console.log(`not granted ${NOTIFY}: ${(e as Error).message.trim()}`)
    }
  },
  launch: (hello) => [
    'bun',
    'bin/android-kotlin.ts',
    'report',
    serial,
    hello.androidId,
  ],
})
