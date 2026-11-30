// What this app's shell must be, checked from inside it: built from this app's config, it has
// location on a phone, answers where the device is without asking, and refuses what the
// config does not declare. The run allows location beforehand and puts the device in Zurich
// (bin/contract-shell.ts).
import type { Bridge, Native, NativeConfig } from 'tosijs-native'

type Outcome = { name: string; outcome: 'passed' | 'failed'; error?: string }

const ZURICH = { latitude: 47.3769, longitude: 8.5417 }

export async function checkShell(
  config: NativeConfig,
  bridge: Bridge,
  native: Native
): Promise<Outcome[]> {
  const declared = Object.keys(config.capabilities ?? {})
  const phone = native.target === 'ios' || native.target === 'android'
  const cases: [string, () => Promise<void>][] = [
    [
      'the shell has only capabilities this app declares, and location on a phone',
      async () => {
        const info = await bridge.call('info', {})
        const extra = info.capabilities.filter(
          (name: string) => !declared.includes(name)
        )
        if (extra.length > 0) throw new Error(`it also has ${extra.join(', ')}`)
        if (phone && !native.can('location'))
          throw new Error('it has no location')
      },
    ],
    [
      'where the device is comes from the system, where the run put it',
      async () => {
        if (!native.can('location')) return
        const state = await native.permissions.query('location')
        if (state !== 'granted') throw new Error(`location is ${state}`)
        const fix = await native.location.current()
        if (fix == null) throw new Error('no fix')
        const off = Math.hypot(
          fix.latitude - ZURICH.latitude,
          fix.longitude - ZURICH.longitude
        )
        if (off > 0.01)
          throw new Error(
            `the fix ${fix.latitude}, ${fix.longitude} is not Zurich`
          )
      },
    ],
    [
      'a watch keeps going in the background, as this app declares',
      async () => {
        if (!native.can('location')) return
        const { status } = await native.location.watch({ distance: 5 })
        await native.location.stop()
        if (status !== 'background') throw new Error(`status ${status}`)
      },
    ],
    [
      'the shell itself refuses what this app does not declare',
      async () => {
        const undeclared: [string, any, string][] = [
          ['tasks.info', {}, 'tasks'],
          ['files.list', {}, 'files'],
          ['media.stop', {}, 'backgroundAudio'],
        ]
        for (const [method, args, capability] of undeclared) {
          const answer = await bridge.call(method, args).then(
            (value: unknown) => `answered ${JSON.stringify(value)}`,
            (error: Error) => error.message
          )
          if (!answer.includes(capability) || answer.startsWith('answered'))
            throw new Error(`${method}: ${answer}`)
        }
      },
    ],
  ]
  const report: Outcome[] = []
  for (const [name, run] of cases) {
    try {
      await run()
      report.push({ name, outcome: 'passed' })
    } catch (error) {
      report.push({ name, outcome: 'failed', error: (error as Error).message })
    }
  }
  return report
}
