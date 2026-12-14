#!/usr/bin/env bun
/*
  This repo's own runs of the hello app (shells/hello): build, install and open it in a shell,
  or read a contract report back from logcat. Not part of the package. An app is built by the
  `tosijs-native` command, whose scripts (bin/ios.ts, bin/mac.ts, bin/android-kotlin.ts,
  bin/android.ts) are modules only, so nothing shipped reaches the hello app or the library
  build behind it (release-doctor's "shipped relative specifiers resolve" holds that).

    bun bin/hello-run.ts ios                                   # bun run ios
    bun bin/hello-run.ts mac                                   # bun run app:swift
    bun bin/hello-run.ts android [try <mode>]                  # bun run android
    bun bin/hello-run.ts android report <serial> <id> <session>
    bun bin/hello-run.ts android-tauri                         # bun run android:tauri
    bun bin/hello-run.ts android-tauri report <serial>
*/
import { run } from './app'

const [where, verb, value, id, session] = process.argv.slice(2)
const hello = async () => (await import('./hello')).helloApp()

if (where === 'ios') {
  const { buildIosApp, launchInSimulator } = await import('./ios')
  const app = await hello()
  const bundle = await buildIosApp(app, { debug: true })
  run(['open', '-a', 'Simulator'])
  const udid = launchInSimulator(bundle, app.id)
  console.log(`launched ${app.id} on simulator ${udid}`)
} else if (where === 'mac') {
  const { buildMacApp } = await import('./mac')
  console.log(`built ${await buildMacApp(await hello())}`)
} else if (where === 'android') {
  const { buildKotlinApk, launch, reportFromLogcat } = await import(
    './android-kotlin'
  )
  if (verb === 'report') {
    await reportFromLogcat(value, id, session)
  } else {
    const { adb, emulatorTarget } = await import('./android')
    const app = await hello()
    const apk = await buildKotlinApk(app, { debug: true })
    const serial = await emulatorTarget()
    const s = ['-s', serial]
    adb(...s, 'install', '-r', apk)
    adb(...s, 'shell', 'am', 'force-stop', app.androidId)
    // Not a contract run, whatever an interrupted one left behind.
    adb(...s, 'shell', 'run-as', app.androidId, 'rm', '-f', 'contract', 'try')
    if (verb === 'try' && /^[a-z-]+$/.test(value ?? '')) {
      adb(...s, 'shell', `run-as ${app.androidId} sh -c 'echo ${value} > try'`)
    }
    launch(serial, app.androidId)
    console.log(`launched ${app.androidId} (Kotlin shell) on ${serial}`)
  }
} else if (where === 'android-tauri') {
  const {
    APK,
    PACKAGE,
    adb,
    buildAndroidApk,
    emulatorTarget,
    launch,
    reportFromLogcat,
  } = await import('./android')
  if (verb === 'report') {
    await reportFromLogcat(value)
  } else {
    // tauri.conf.json embeds the hello app's staged web build.
    await hello()
    buildAndroidApk()
    const serial = await emulatorTarget()
    adb('-s', serial, 'install', '-r', APK)
    launch(serial)
    console.log(`launched ${PACKAGE} on ${serial}`)
  }
} else {
  console.error(
    'usage: bun bin/hello-run.ts <ios | mac | android | android-tauri> [report …]'
  )
  process.exit(1)
}
