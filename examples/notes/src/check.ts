// What this app's shell must be, checked from inside it: the shell was built from this
// app's config, so it has what the config declares, and refuses what it does not.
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
      'the shell has only capabilities this app declares, and files among them',
      async () => {
        const info = await bridge.call('info', {})
        const extra = info.capabilities.filter(
          (name: string) => !declared.includes(name)
        )
        if (extra.length > 0) throw new Error(`it also has ${extra.join(', ')}`)
        if (!native.can('files')) throw new Error('it has no files')
      },
    ],
    [
      'a note is written, listed, read and removed',
      async () => {
        const name = 'check-note.txt'
        if (!(await native.files.writeText(name, 'héllo')))
          throw new Error('not written')
        const listed = (await native.files.list()).map((file) => file.name)
        if (!listed.includes(name)) throw new Error(`listed ${listed}`)
        const read = await native.files.readText(name)
        if (read !== 'héllo') throw new Error(`read ${JSON.stringify(read)}`)
        await native.files.remove(name)
        if ((await native.files.readText(name)) !== null)
          throw new Error('still there after remove')
      },
    ],
    [
      'the shell itself refuses what this app does not declare',
      async () => {
        // Straight to the bridge: the API would refuse these before the shell saw them.
        const undeclared: [string, any, string][] = [
          ['awake.set', { on: true }, 'keepAwake'],
          ['links.open', { url: 'https://tosijs.net/' }, 'openExternal'],
          ['notifications.pending', {}, 'notifications'],
          ['permissions.query', { name: 'microphone' }, 'microphone'],
          ['reviews.request', {}, 'reviews'],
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
    [
      'the page cannot reach the network, which this app does not declare',
      async () => {
        let refused = false
        const seen = () => (refused = true)
        document.addEventListener('securitypolicyviolation', seen)
        const outcome = await fetch('https://example.com/').then(
          () => 'fetched',
          () => 'failed'
        )
        await new Promise((done) => setTimeout(done, 50))
        document.removeEventListener('securitypolicyviolation', seen)
        if (outcome === 'fetched' || !refused)
          throw new Error(`the fetch ${outcome}, and no policy refused it`)
      },
    ],
    [
      'an app with no products owns nothing',
      async () => {
        const { owned } = await bridge.call('products.owned', {})
        if (owned.length > 0) throw new Error(`owned ${owned}`)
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
