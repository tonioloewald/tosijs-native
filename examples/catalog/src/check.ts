// What this app's shell must be, checked from inside it: built from a config that declares
// nothing, it has nothing; and the page's history works in it, which the nav stack's back
// (Android's back gesture among them) rests on.
import type { Bridge, Native, NativeConfig } from 'tosijs-native'
import { getListItem, tosi } from 'tosijs'
import { row, tosiList, tosiNavStack, tosiPage } from '../../shared/controls'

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
    ...(native.target === 'ios'
      ? ([
          [
            'a tap on the status bar scrolls the page in front back to its top',
            async () => {
              const page = [
                ...document.querySelectorAll<any>('tosi-page'),
              ].find((p) => p.checkVisibility())
              if (!page) throw new Error('no page in front')
              // Tall enough to scroll, for the length of the check.
              const filler = document.createElement('div')
              filler.style.height = '3000px'
              page.append(filler)
              try {
                await new Promise((done) => setTimeout(done, 300))
                page.scroller.scrollTop = 400
                await new Promise((done) => setTimeout(done, 300))
                if (page.scroller.scrollTop < 300)
                  throw new Error(
                    'the page would not scroll down to begin with'
                  )
                // A wait for the shell's sweep, as a tap a moment after the page changed.
                await new Promise((done) => setTimeout(done, 700))
                await bridge.call('debug.top' as any, {})
                let top = page.scroller.scrollTop
                for (let i = 0; i < 40 && top > 0; i++) {
                  await new Promise((done) => setTimeout(done, 50))
                  top = page.scroller.scrollTop
                }
                if (top > 0) throw new Error(`the page stayed ${top} px down`)
              } finally {
                filler.remove()
              }
            },
          ],
        ] as [string, () => Promise<void>][])
      : []),
    [
      'going back, the page a pop returns to is told before it shows, with the page leaving',
      async () => {
        // Out of sight, and inert so it is not the shown stack: history stays the app's.
        const holder = document.createElement('div')
        holder.inert = true
        Object.assign(holder.style, {
          position: 'fixed',
          left: '-2000px',
          top: '0',
          width: '400px',
          height: '600px',
        })
        const first = tosiPage({ heading: 'First' })
        const second = tosiPage({ heading: 'Second' })
        const stack = tosiNavStack(first)
        holder.append(stack)
        document.body.append(holder)
        try {
          stack.push(second)
          // Told as the pop starts, before anything moves: no timer or frame to wait for,
          // which a window out of sight may not give.
          const told: { leaving: unknown; there: boolean }[] = []
          first.addEventListener('uncover', (event) =>
            told.push({
              leaving: (event as CustomEvent).detail,
              there: second.isConnected,
            })
          )
          stack.pop()
          if (told.length !== 1) throw new Error(`told ${told.length} times`)
          const [{ leaving, there }] = told
          if (leaving !== second)
            throw new Error('told of another page than the one leaving')
          if (!there) throw new Error('told only once the page had gone')
        } finally {
          holder.remove()
        }
      },
    ],
    [
      "a row's swipe actions are reachable without a swipe: its Actions button offers them as a menu",
      async () => {
        // A bound list, as apps have: its rows are clones of one, sharing its handlers.
        const { catalogSwipeCheck: data } = tosi({
          catalogSwipeCheck: {
            items: [
              { id: 1, title: 'First' },
              { id: 2, title: 'Second' },
            ],
          },
        })
        const opened: string[] = []
        const ran: string[] = []
        const holder = document.createElement('div')
        Object.assign(holder.style, {
          position: 'fixed',
          left: '-2000px',
          top: '0',
          width: '400px',
        })
        holder.append(
          tosiList(
            ...data.items.tosi.listBinding(
              (_, item) =>
                row({
                  title: item.title,
                  opens: true,
                  onClick: (event) =>
                    opened.push(getListItem(event.target as Element).title),
                  swipe: (shown) => ({
                    leading: [
                      {
                        label: `Star ${shown.title}`,
                        run: (it) => ran.push(`star ${it.title}`),
                      },
                    ],
                    trailing: [
                      {
                        label: 'Remove',
                        full: false,
                        run: (it) => ran.push(`remove ${it.title}`),
                      },
                    ],
                  }),
                }),
              { idPath: 'id' }
            )
          )
        )
        document.body.append(holder)
        const settle = () => new Promise((done) => setTimeout(done, 100))
        try {
          let rows: HTMLElement[] = []
          for (let i = 0; i < 20 && rows.length < 2; i++) {
            await settle()
            rows = [...holder.querySelectorAll<HTMLElement>('.tosi-row')]
          }
          if (rows.length !== 2) throw new Error(`${rows.length} rows drawn`)
          const second = rows[1]
          const more = second.querySelector<HTMLElement>('button.tosi-row-more')
          if (more == null) throw new Error('the row has no Actions button')
          if (more.closest('[aria-hidden="true"], button:not(.tosi-row-more)'))
            throw new Error(
              'it is hidden from assistive tech, or inside a button'
            )
          if (!more.getAttribute('aria-label'))
            throw new Error('it has no name')
          more.click()
          await settle()
          const menus = document.querySelectorAll('.tosi-menu')
          const menu = menus[menus.length - 1]
          const items = [
            ...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
          ]
          const labels = items.map((each) => each.textContent?.trim())
          if (labels.join('|') !== 'Star Second|Remove')
            throw new Error(`the menu offers ${JSON.stringify(labels)}`)
          if (document.activeElement !== items[0])
            throw new Error('the menu was not given focus')
          if (opened.length > 0) throw new Error('the row opened as well')
          items[1].click()
          await settle()
          if (ran.join('|') !== 'remove Second')
            throw new Error(`ran ${JSON.stringify(ran)}`)
          if (document.querySelectorAll('.tosi-menu').length > 0)
            throw new Error('the menu stayed open')
          // The row's own button still does the row's own thing.
          second.querySelector<HTMLElement>('button.tosi-row-main')?.click()
          await settle()
          if (opened.join('|') !== 'Second')
            throw new Error(`a tap on the row opened ${JSON.stringify(opened)}`)
        } finally {
          holder.remove()
        }
      },
    ],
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
