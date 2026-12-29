/*
  `tosijs-native/build`: what an app's own scripts use to build and run it as the `tosijs-native`
  command does (a check that launches the app in a debug shell and reads what it reports, say):
  the app's description, the iOS and Android builds, launching on Android, adb, and the Android
  device a script that changes things may use (never a phone unless ANDROID_SERIAL names it); and the
  iOS Simulator: which one, simctl, an app's cues as it goes, and asking it as Siri does.
  TypeScript, run by Bun from the package: nothing here needs the tjs plugin.
*/
export { loadApp, type App } from './app'
export { buildIosApp, type TestStore } from './ios'
export { buildKotlinApk, launch } from './android-kotlin'
export { adb, adbPath, emulatorTarget } from './android'
export {
  askLibrary,
  cues,
  silentPush,
  simctl,
  simulatorTarget,
  type LibraryAnswer,
  type SimulatorTarget,
} from './simulator'
