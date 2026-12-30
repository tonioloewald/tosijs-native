// The Simulator's helpers (simulator.ts), with no Simulator: which device is picked, and an app's
// cues read from what a command prints. bin/library-ios.ts and bin/tasks-ios.ts use the rest.
import { expect, test } from 'bun:test'
import { cuesOf, pickSimulator } from './simulator'

const device = (name: string, udid: string, state = 'Shutdown') => ({
  name,
  udid,
  state,
})

test('the device named exactly, else by its start; a booted one first, then the newest iOS', () => {
  // In no order, as simctl lists them, and 10 after 5.
  const devices = {
    'com.apple.CoreSimulator.SimRuntime.iOS-26-10': [
      device('iPhone 17 Pro', 'c'),
      device('iPad Air', 'd'),
    ],
    'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [
      device('iPhone 17 Pro', 'a'),
      device('iPhone 17 Pro Max', 'b', 'Booted'),
      device('iPad Air', 'f'),
    ],
    'com.apple.CoreSimulator.SimRuntime.tvOS-26-5': [
      device('iPhone 17 Pro', 'e', 'Booted'),
    ],
  }
  const picked = (kind: string) => pickSimulator(devices, kind)?.udid ?? null
  // Not the Pro Max, which starts the same and is booted.
  expect(picked('iPhone 17 Pro')).toBe('c')
  expect(picked('iPhone')).toBe('b')
  expect(picked('iPad')).toBe('d')
  expect(picked('Apple TV')).toBe(null)
})

const cued = async (script: string, seconds = 5) => {
  const heard: string[] = []
  try {
    for await (const cue of cuesOf(
      ['sh', '-c', script],
      { TOLD: 'yes' },
      seconds
    ))
      heard.push(cue)
  } catch (e) {
    heard.push(`threw: ${(e as Error).message}`)
  }
  return heard
}

test("an app's cues, one at a time, until done", async () => {
  // simctl's own lines, a carriage return from the terminal, a line in two pieces, and what follows done.
  const script = `echo 'net.example: 123'; printf 'x TOSIJS_NATIVE_CUE ok one\\r\\nTOSIJS_NATIVE_CUE ok'; sleep 0.1; echo " two $TOLD"; echo 'TOSIJS_NATIVE_CUE done'; echo 'TOSIJS_NATIVE_CUE late'; sleep 30`
  const start = Date.now()
  expect(await cued(script)).toEqual(['ok one', 'ok two yes'])
  // The app is let go at done, not waited for.
  expect(Date.now() - start).toBeLessThan(5000)
})

test('an app that ends, or goes quiet, before done is an error', async () => {
  expect(await cued("echo 'TOSIJS_NATIVE_CUE ok one'")).toEqual([
    'ok one',
    'threw: the app ended before it cued "done"',
  ])
  expect(await cued('exec sleep 30', 0.3)).toEqual([
    'threw: the app did not cue "done" in 0.3 seconds',
  ])
})
