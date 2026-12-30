/*
  The iOS Simulator for a script that runs an app in it (board #5847): which one, simctl, what the
  app cues as it goes, and the silent push a debug shell takes as Siri's ask or a background run.
  The Simulator's counterpart to `emulatorTarget()` (./android.ts), exported from
  `tosijs-native/build`:

    const phone = simulatorTarget()
    try {
      simctl('install', phone.udid, await buildIosApp(app, { debug: true }))
      for await (const cue of cues(phone.udid, app.id, { attempt: 'playback' })) console.log(cue)
    } finally {
      phone.close()
    }

  A cue is a line the page has the debug shell print:
  `nativeBridge().call('debug.cue', { cue: 'ok it plays' })`, and `done` once there is no more.
*/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from './app'

/** `xcrun simctl …`: what it printed, or an error with what it said was wrong. */
export const simctl = (...args: string[]): string =>
  run(['xcrun', 'simctl', ...args])

export type SimulatorTarget = {
  udid: string
  name: string
  /** Shuts it down if this script booted it: one left running keeps gigabytes. */
  close(): void
}

type Device = { name: string; udid: string; state: string }

/**
 * The device called `kind`, else one whose name starts so (`iPhone`): one already booted first, then
 * the newest iOS has. Null if there is none.
 */
export function pickSimulator(
  devices: Record<string, Device[]>,
  kind: string
): Device | null {
  // simctl lists the runtimes in no order.
  const all = Object.entries(devices)
    .filter(([runtime]) => runtime.includes('iOS'))
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .flatMap(([, list]) => list)
  const named = all.filter((device) => device.name === kind)
  const matching = named.length
    ? named
    : all.filter((device) => device.name.startsWith(kind))
  return (
    matching.find((device) => device.state === 'Booted') ??
    matching.at(-1) ??
    null
  )
}

/**
 * A booted Simulator to run on: SIMULATOR_UDID's exactly, else the one SIMULATOR or `kind` names
 * (`iPhone 17 Pro Max`, or a start: `iPad`), booted if it isn't.
 */
export function simulatorTarget(
  kind = process.env.SIMULATOR ?? 'iPhone'
): SimulatorTarget {
  const { devices } = JSON.parse(
    simctl('list', 'devices', 'available', '-j')
  ) as { devices: Record<string, Device[]> }
  const exactly = process.env.SIMULATOR_UDID
  const device = exactly
    ? Object.values(devices)
        .flat()
        .find((each) => each.udid === exactly)
    : pickSimulator(devices, kind)
  if (!device)
    throw new Error(
      exactly
        ? `no Simulator has the UDID ${exactly} (SIMULATOR_UDID)`
        : `no ${kind} simulator: add one, or an iOS runtime, in Xcode, or name another with SIMULATOR`
    )
  const { udid, name } = device
  const booted = device.state === 'Booted'
  if (!booted) {
    simctl('boot', udid)
    simctl('bootstatus', udid, '-b')
  }
  return {
    udid,
    name,
    close() {
      if (!booted) simctl('shutdown', udid)
    },
  }
}

/**
 * What a launch must set for a debug build's test store to start. StoreKitTest loads XCTest by a path
 * only Xcode has, and stops the app when it is missing; simctl hands SIMCTL_CHILD_* variables to the
 * app without the prefix. Launched without this (a tap on the icon), the app runs with no test session.
 */
export function testStoreEnvironment(): Record<string, string> {
  const developer = run(['xcode-select', '-p']).trim()
  return {
    SIMCTL_CHILD_DYLD_FRAMEWORK_PATH: `${developer}/Platforms/iPhoneSimulator.platform/Developer/Library/Frameworks`,
  }
}

/** The cues in what `command` prints, until `done`, or an error once `seconds` are up. */
export async function* cuesOf(
  command: string[],
  env: Record<string, string>,
  seconds: number
): AsyncGenerator<string, void> {
  const running = Bun.spawn(command, {
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'inherit',
  })
  let late = false
  const timer = setTimeout(() => {
    late = true
    running.kill()
  }, seconds * 1000)
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for await (const chunk of running.stdout) {
      pending += decoder.decode(chunk, { stream: true })
      const lines = pending.split(/\r?\n/)
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const cue = line.match(/TOSIJS_NATIVE_CUE (.*)$/)?.[1]?.trim()
        if (cue === 'done') return
        if (cue != null) yield cue
      }
    }
    throw new Error(
      late
        ? `the app did not cue "done" in ${seconds} seconds`
        : 'the app ended before it cued "done"'
    )
  } finally {
    clearTimeout(timer)
    running.kill()
  }
}

/**
 * Launches a debug build and gives each cue its page makes (`debug.cue`) as it comes, until `done`.
 * `attempt` is what the page is asked to try (`debug.mode`'s `try`); `env` is the app's own
 * environment. `testStore`: its test store sells, and answers its own sheets, so a purchase goes
 * through with nobody there. Throws if the app ends, or takes longer than `seconds`, first.
 */
export const cues = (
  udid: string,
  appId: string,
  {
    attempt = '',
    env = {},
    testStore = false,
    seconds = 240,
  }: {
    attempt?: string
    env?: Record<string, string>
    testStore?: boolean
    seconds?: number
  } = {}
): AsyncGenerator<string, void> =>
  cuesOf(
    [
      'xcrun',
      'simctl',
      'launch',
      '--console-pty',
      '--terminate-running-process',
      udid,
      appId,
    ],
    // simctl hands the app what starts so, without the start.
    {
      ...(testStore ? testStoreEnvironment() : {}),
      ...Object.fromEntries(
        Object.entries({
          ...env,
          ...(testStore ? { TOSIJS_NATIVE_CONTRACT: '1' } : {}),
          ...(attempt ? { TOSIJS_NATIVE_TRY: attempt } : {}),
        }).map(([name, value]) => [`SIMCTL_CHILD_${name}`, value])
      ),
    },
    seconds
  )

/**
 * A silent push: a debug build is launched in the background by it, closed or not, as iOS launches
 * one for a background run, and runs its task (the Simulator cannot run a refresh task itself). It
 * only reaches an app that has been opened.
 */
export function silentPush(udid: string, appId: string) {
  const folder = mkdtempSync(join(tmpdir(), 'tosijs-push-'))
  const payload = join(folder, 'push.json')
  writeFileSync(payload, JSON.stringify({ aps: { 'content-available': 1 } }))
  try {
    simctl('push', udid, appId, payload)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** What the page answered: `native.library`'s answer, how long it took, and whether the app was closed. */
export type LibraryAnswer = {
  status: string
  ms: number
  cold: boolean
  id?: string
  title?: string
  subtitle?: string
}

/**
 * Asks a debug build for something by name as Siri does (`native.library.onAsk`), by a silent push:
 * the same launch in the background, and the same way through the shell from there. `look`: only
 * what it would play. A null `name`: whatever the app would carry on with. Null if nothing came in
 * 20 seconds.
 */
export async function askLibrary(
  udid: string,
  appId: string,
  name: string | null,
  more: { look?: boolean; latest?: boolean } = {}
): Promise<LibraryAnswer | null> {
  // Found each time: installing the app again moves it.
  const tmp = join(
    simctl('get_app_container', udid, appId, 'data').trim(),
    'tmp'
  )
  const answer = join(tmp, 'library-asked.json')
  const question = join(tmp, 'library-ask.json')
  rmSync(answer, { force: true })
  writeFileSync(question, JSON.stringify({ name, ...more }))
  try {
    silentPush(udid, appId)
    for (let i = 0; i < 80; i++) {
      await Bun.sleep(250)
      try {
        return JSON.parse(readFileSync(answer, 'utf8'))
      } catch {
        // Not answered yet.
      }
    }
    return null
  } finally {
    // One nothing took isn't to be taken for the next push's.
    rmSync(question, { force: true })
  }
}
