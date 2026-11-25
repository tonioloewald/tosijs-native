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
