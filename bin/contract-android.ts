// The contract suite inside the superseded Tauri shell on Android (see bin/contract-shell.ts
// and bin/android.ts): the launch step starts the app in contract mode and prints the
// report line it reads from logcat.
import { APK, adb, buildAndroidApk, emulatorTarget } from './android'
import { runShellContract } from './contract-shell'

let serial = ''
await runShellContract({
  name: 'android',
  build: async () => {
    buildAndroidApk()
    serial = await emulatorTarget()
    adb('-s', serial, 'install', '-r', APK)
  },
  launch: () => ['bun', 'bin/hello-run.ts', 'android-tauri', 'report', serial],
})
