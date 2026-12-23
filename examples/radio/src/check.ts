// What this app's shell must be, checked from inside it: built from this app's config, it has
// background audio where the platform does, and refuses what the config does not declare.
import type { Bridge, Native, NativeConfig } from 'tosijs-native'

type Outcome = { name: string; outcome: 'passed' | 'failed'; error?: string }

export async function checkShell(
  config: NativeConfig,
  bridge: Bridge,
  native: Native
): Promise<Outcome[]> {
  const declared = Object.keys(config.capabilities ?? {})
  const cases: [string, () => Promise<void>][] = [
    [
      'the shell has only capabilities this app declares, and background audio',
      async () => {
        const info = await bridge.call('info', {})
        const extra = info.capabilities.filter(
          (name: string) => !declared.includes(name)
        )
        if (extra.length > 0) throw new Error(`it also has ${extra.join(', ')}`)
        if (!native.can('backgroundAudio'))
          throw new Error('it has no background audio')
      },
    ],
    [
      'telling the system what is playing answers where it can play',
      async () => {
        const { status } = await native.media.update({
          title: 'Check',
          playing: false,
        })
        if (!['background', 'foreground'].includes(status))
          throw new Error(`status ${status}`)
        await native.media.stop()
      },
    ],
    [
      'a track asked for by name plays, and one it has not is refused',
      async () => {
        if (!native.can('library')) return
        const ask = async (name: string) =>
          (await bridge.call('debug.library', { from: 'siri', name })).status
        const missing = await ask('Nothing Like It')
        if (missing !== 'notFound')
          throw new Error(`a track it hasn't: ${missing}`)
        const found = await ask('silence two')
        if (found !== 'playing') throw new Error(`Silence Two: ${found}`)
        await native.media.stop()
      },
    ],
    [
      'nothing is owned, and asking what it costs answers, store or no store',
      async () => {
        if (native.entitlements.has('supporter'))
          throw new Error('a new install is a supporter')
        const { prices } = await bridge.call('products.prices', {})
        const price = prices.radio_supporter
        if (price != null && price.period !== 'year')
          throw new Error(`priced as ${JSON.stringify(price)}`)
      },
    ],
    [
      'the shell itself refuses what this app does not declare',
      async () => {
        const undeclared: [string, any, string][] = [
          ['tasks.info', {}, 'tasks'],
          ['files.list', {}, 'files'],
          ['share.open', { text: 'x' }, 'share'],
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
