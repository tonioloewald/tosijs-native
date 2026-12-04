// What this app's shell must be, checked from inside it: built from a config that declares
// nothing, it has nothing; and the page's history works in it, which the nav stack's back
// (Android's back gesture among them) rests on.
import type { Bridge, Native, NativeConfig } from 'tosijs-native'

type Outcome = { name: string; outcome: 'passed' | 'failed'; error?: string }

const popped = () =>
  new Promise<unknown>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('no popstate')), 2000)
    addEventListener(
      'popstate',
      (event) => {
        clearTimeout(timer)
        done((event as PopStateEvent).state)
      },
      { once: true }
    )
  })

export async function checkShell(
  config: NativeConfig,
  bridge: Bridge,
  native: Native
): Promise<Outcome[]> {
  const cases: [string, () => Promise<void>][] = [
    [
      'the shell has settings and nothing else, as this app declares',
      async () => {
        const info = await bridge.call('info', {})
        if (info.capabilities.join() !== 'settings')
          throw new Error(`it has ${info.capabilities.join(', ') || 'nothing'}`)
      },
    ],
    [
      'a setting is kept by the shell and read back with its default filled in',
      async () => {
        if (!(await native.settings.set('volume', 25)))
          throw new Error('not set')
        const { values } = await bridge.call('settings.values', {})
        if (values.volume !== 25)
          throw new Error(`the shell holds ${JSON.stringify(values)}`)
        if (native.settings.values().display.textSize !== 3)
          throw new Error('the default was not filled in')
        await native.settings.set('volume', 70)
      },
    ],
    [
      'the shell itself refuses what this app does not declare',
      async () => {
        const undeclared: [string, any, string][] = [
          ['files.list', {}, 'files'],
          ['share.open', { text: 'x' }, 'share'],
          ['links.open', { url: 'https://tosijs.net/' }, 'openExternal'],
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
      'a history entry goes back in the page, which stays loaded',
      async () => {
        const marker = Math.random()
        ;(globalThis as any).catalogMarker = marker
        history.pushState({ catalogCheck: 1 }, '')
        history.pushState({ catalogCheck: 2 }, '')
        const back = popped()
        history.back()
        const state = (await back) as { catalogCheck?: number } | null
        if (state?.catalogCheck !== 1)
          throw new Error(`back reached ${JSON.stringify(state)}`)
        const again = popped()
        history.back()
        await again
        if ((globalThis as any).catalogMarker !== marker)
          throw new Error('the page was loaded again')
      },
    ],
    // Android's Back: the shell goes back in the page's history before it leaves the app.
    // Only half of it can be checked from script: Chromium skips, for Back, entries a page
    // pushed without a tap (its history intervention, against pages that trap Back), so a
    // pushState from here is skipped. A pushed page does go back (by hand, adb tapping a row
    // then pressing Back, 2026-12-03); what is checked is that with nothing to go back to,
    // Back is left to the system, which leaves the app.
    ...(native.target === 'android'
      ? ([
          [
            "Android's Back is left to the system when the page has nothing to go back to",
            async () => {
              const { handled } = await bridge.call('debug.back' as any, {})
              if (handled)
                throw new Error('the shell took Back with no history')
            },
          ],
        ] as [string, () => Promise<void>][])
      : []),
    [
      'an app with no products owns nothing',
      async () => {
        const { owned } = await bridge.call('products.owned', {})
        if (owned.length > 0) throw new Error(`owned ${owned}`)
        if (config.products.length > 0)
          throw new Error('the config lists products')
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
