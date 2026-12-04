// The Android build's environment, on an SDK as Android Studio installs it: no NDK.
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const saved = {
  ANDROID_HOME: process.env.ANDROID_HOME,
  JAVA_HOME: process.env.JAVA_HOME,
}
const sdk = mkdtempSync(join(tmpdir(), 'tosijs-native-sdk-'))
mkdirSync(join(sdk, 'platform-tools'))
writeFileSync(join(sdk, 'platform-tools/adb'), '')
process.env.ANDROID_HOME = sdk
process.env.JAVA_HOME = join(sdk, 'jdk')
// Imported after the environment is set: the SDK's place is read when the module loads.
const { androidEnv, androidSetup, tauriAndroidEnv } = await import('./android')

afterAll(() => {
  for (const [key, value] of Object.entries(saved))
    if (value == null) delete process.env[key]
    else process.env[key] = value
  rmSync(sdk, { recursive: true, force: true })
})

test('an SDK with no NDK is enough for the Kotlin build, and doctor agrees', () => {
  expect(androidSetup().problems).toEqual([])
  const env = androidEnv()
  expect(env.ANDROID_HOME).toBe(sdk)
  expect(env.JAVA_HOME).toBe(join(sdk, 'jdk'))
})

test('only the Tauri build asks for an NDK, and says how to get one', () => {
  expect(() => tauriAndroidEnv()).toThrow(/NDK/)
})
