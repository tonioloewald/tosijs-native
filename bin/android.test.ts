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
const { androidEnv, androidSetup, tauriAndroidEnv, chooseEmulator } =
  await import('./android')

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

/*
  The device a script that changes things may use (emulatorTarget, board #5271): never a phone
  unless ANDROID_SERIAL names it, even one that comes online while the emulator boots (the 0.7.0
  review: device()'s wait took it). A scripted adb: each call to `devices` gives the next listing.
*/
const scripted = (listings: string[], booted: string[] = []) => {
  let call = 0
  const said: string[] = []
  let started = 0
  return {
    said,
    started: () => started,
    io: {
      devices: () =>
        'List of devices attached\n' +
        listings[Math.min(call++, listings.length - 1)],
      startAvd: () => void started++,
      booted: (serial: string) => booted.includes(serial),
      sleep: async () => {},
      say: (line: string) => void said.push(line),
    },
  }
}

test('a phone that comes online while the emulator boots is never taken', async () => {
  delete process.env.ANDROID_SERIAL
  // Unauthorized at first, then ready; the emulator offline, then gone.
  const adb = scripted(
    [
      'R5CX1234\tunauthorized\nemulator-5554\toffline',
      'R5CX1234\tdevice\nemulator-5554\toffline',
      'R5CX1234\tdevice',
    ],
    ['R5CX1234']
  )
  await expect(chooseEmulator(adb.io, 5)).rejects.toThrow(/no emulator booted/)
  expect(adb.started()).toBe(1)
  expect(adb.said.join()).toMatch(/starting the tosijs-android emulator/)
})

test('with no AVD and a phone arriving, it waits for an emulator and gives up', async () => {
  delete process.env.ANDROID_SERIAL
  const adb = scripted(['', 'R5CX1234\tdevice'], ['R5CX1234'])
  await expect(chooseEmulator(adb.io, 3)).rejects.toThrow(
    /is there an AVD named tosijs-android/
  )
})

test('a lone phone is refused, a named one used, and an emulator taken once booted', async () => {
  delete process.env.ANDROID_SERIAL
  await expect(
    chooseEmulator(scripted(['R5CX1234\tdevice']).io, 3)
  ).rejects.toThrow(/a phone is used only when ANDROID_SERIAL names it/)
  const booting = scripted(['emulator-5554\tdevice\nR5CX1234\tdevice'], [])
  await expect(chooseEmulator(booting.io, 2)).rejects.toThrow(
    /no emulator booted/
  )
  expect(
    await chooseEmulator(
      scripted(['R5CX1234\tdevice\nemulator-5554\tdevice'], ['emulator-5554'])
        .io,
      3
    )
  ).toBe('emulator-5554')
  process.env.ANDROID_SERIAL = 'R5CX1234'
  try {
    expect(await chooseEmulator(scripted(['R5CX1234\tdevice']).io, 1)).toBe(
      'R5CX1234'
    )
  } finally {
    delete process.env.ANDROID_SERIAL
  }
})
