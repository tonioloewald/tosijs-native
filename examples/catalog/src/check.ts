// What this app's shell must be, checked from inside it: built from a config that declares
// nothing, it has nothing; and the page's history works in it, which the nav stack's back
// (Android's back gesture among them) rests on.
import type { Bridge, Native, NativeConfig } from 'tosijs-native'
import { getListItem, tosi } from 'tosijs'
import { popMenu, removeLastMenu } from 'tosijs-ui/menu'
import { tosiSelect } from 'tosijs-ui/select'
import { applyThemePreset } from 'tosijs-ui/theme-data'
import { appliedTheme } from 'tosijs-native/look'
import {
  closeCover,
  openCover,
  row,
  rowHeight,
  tosiList,
  tosiNavStack,
  tosiPage,
} from 'tosijs-native/controls'

type Outcome = {
  name: string
  outcome: 'passed' | 'failed' | 'skipped'
  error?: string
}

// A case that cannot run here says why, and is counted as skipped, never as passed.
class Skip extends Error {}
// No case may hold up the report: a hidden web view suspends animation frames and throttles
// timers, and a case waiting on them never ends (the 0.8.2 review: the mac run lost every result).
const CASE_LIMIT = 20_000

// A page holding these, off screen, for the anchoring cases.
const holdPage = (body: Element) => {
  const holder = document.createElement('div')
  holder.inert = true
  Object.assign(holder.style, {
    position: 'fixed',
    left: '-2000px',
    top: '0',
    width: '400px',
    height: '600px',
  })
  const page = tosiPage({ heading: 'Anchored', large: true }, body)
  holder.append(page)
  document.body.append(holder)
  return { page, holder }
}
const frames = async (n: number) => {
  for (let i = 0; i < n; i++)
    await new Promise((done) => requestAnimationFrame(done))
}
// Anchoring answers resizes (ResizeObserver), which a hidden web view never delivers.
const needsDrawing = () => {
  if (document.visibilityState === 'hidden')
    throw new Skip(
      'the shell window is not drawn (hidden), so no resize is ever delivered'
    )
}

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
      // With neither cloudSaves nor deviceBackup, Android's build turns backup off: the saves stay
      // on the device. iOS's backups hold an app's container whatever it declares.
      'without deviceBackup the saves are in no backup on Android',
      async () => {
        const { target } = await bridge.call('info', {})
        const durability = target === 'ios' ? 'backup' : 'device'
        if (native.durability !== durability)
          throw new Error(`durability ${native.durability}, not ${durability}`)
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
      // At the system's accessibility text sizes a row's words wrap and it grows to hold them, as
      // iOS's lists do; at the ordinary ones it is one line of the look's height (#5790).
      'a row too long for its line wraps at the accessibility text sizes, and only then',
      async () => {
        const root = document.documentElement
        const before = root.style.getPropertyValue('--tosi-text-scale')
        const long = 'Shows to keep ready on this device, however long it is'
        const list = tosiList({}, row({ title: long, value: '5 shows' }))
        const { page, holder } = holdPage(list)
        const text = page.querySelector('.tosi-row-title') as HTMLElement
        const line = page.querySelector('.tosi-row') as HTMLElement
        const cut = () => text.scrollWidth > text.clientWidth + 1
        try {
          root.style.setProperty('--tosi-text-scale', '1')
          // The text size is followed by an observer, which runs as a microtask.
          await Promise.resolve()
          const height = line.offsetHeight
          if (!cut() || height !== rowHeight(false, 1))
            throw new Error(`at the ordinary size: ${height}px, cut: ${cut()}`)
          root.style.setProperty('--tosi-text-scale', '2')
          await Promise.resolve()
          if (cut() || line.offsetHeight < text.offsetHeight)
            throw new Error(`at twice the size it is cut off`)
          if (line.offsetHeight < rowHeight(false, 2) + 20)
            throw new Error(`the row did not grow: ${line.offsetHeight}px`)
          // Its value is under it, each with the row's width (a rule with a mistake in it squeezed
          // the title to nothing, and it was not cut off by the measure above).
          const value = page.querySelector('.tosi-row-value') as HTMLElement
          const [above, below] = [text, value].map((each) =>
            each.getBoundingClientRect()
          )
          if (above.width < 200 || below.top < above.bottom - 1)
            throw new Error(
              `title ${Math.round(above.width)}px wide, its value ${Math.round(
                below.top - above.bottom
              )}px under it`
            )
        } finally {
          if (before) root.style.setProperty('--tosi-text-scale', before)
          else root.style.removeProperty('--tosi-text-scale')
          holder.remove()
        }
      },
    ],
    [
      // Every shape row() makes, at the largest text an iPhone has: words at its end go under its
      // title, with a swipe or without; a switch, or nothing there, leaves the row as it was (the
      // 0.11.0 review: a swiping row kept its value beside the title, and an empty value pushed
      // the title off centre).
      "at the largest text each row's value is under its title, and one with no words there is not",
      async () => {
        const root = document.documentElement
        const before = root.style.getPropertyValue('--tosi-text-scale')
        const on = document.createElement('input')
        Object.assign(on, { type: 'checkbox', className: 'tosi-switch' })
        const nothing = () => undefined
        const swipe = { trailing: [{ label: 'Remove', run: nothing }] }
        const title = 'How much of each'
        const shapes: [string, HTMLElement, boolean][] = [
          ['plain', row({ title, value: '1 hour' }), true],
          [
            'opening a page',
            row({ title, value: '1 hour', opens: true, onClick: nothing }),
            true,
          ],
          [
            'swiping',
            row({ title, value: '1 hour', swipe, onClick: nothing }),
            true,
          ],
          ['with a switch', row({ title, value: on }), false],
          ['with an empty value', row({ title, value: '' }), false],
        ]
        const { holder } = holdPage(
          tosiList({}, ...shapes.map(([, each]) => each))
        )
        try {
          root.style.setProperty('--tosi-text-scale', '3.12')
          await Promise.resolve()
          for (const [shape, line, under] of shapes) {
            const box = (part: string) =>
              (
                line.querySelector(`.tosi-row-${part}`) as HTMLElement
              ).getBoundingClientRect()
            const [text, value, all] = [
              box('text'),
              box('value'),
              line.getBoundingClientRect(),
            ]
            const is = value.top >= text.bottom - 1 && value.height > 0
            if (is !== under)
              throw new Error(
                `a row ${shape}: its value is ${
                  is ? '' : 'not '
                }under its title`
              )
            if (text.width < 120)
              throw new Error(`a row ${shape}: its title is ${text.width}px`)
            const middle = (text.top + text.bottom - all.top - all.bottom) / 2
            if (!under && Math.abs(middle) > 2)
              throw new Error(
                `a row ${shape}: its title is ${middle}px off its middle`
              )
          }
        } finally {
          if (before) root.style.setProperty('--tosi-text-scale', before)
          else root.style.removeProperty('--tosi-text-scale')
          holder.remove()
        }
      },
    ],
    [
      // The look keeps a field from being wider than a phone; it may not squeeze a control beside
      // a long line at the ordinary sizes, nor a checkbox at any (the 0.11.0 review: a field of
      // 90px was 58).
      'a control beside a long line keeps its width, and a page never slides sideways for a field',
      async () => {
        const root = document.documentElement
        const before = root.style.getPropertyValue('--tosi-text-scale')
        const line = (control: HTMLElement) => {
          const said = document.createElement('label')
          said.textContent =
            'A long sentence beside it, long enough that it has to wrap onto a second line'
          const held = document.createElement('div')
          held.style.display = 'flex'
          held.append(said, control)
          return held
        }
        const field = document.createElement('input')
        field.style.width = '90px'
        const tick = document.createElement('input')
        tick.type = 'checkbox'
        const alone = document.createElement('input')
        alone.style.width = 'auto'
        const { page, holder } = holdPage(
          (() => {
            const body = document.createElement('div')
            body.append(line(field), line(tick), alone)
            return body
          })()
        )
        try {
          for (const scale of ['1', '3.12']) {
            root.style.setProperty('--tosi-text-scale', scale)
            await Promise.resolve()
            if (scale === '1' && Math.round(field.offsetWidth) !== 90)
              throw new Error(`a field of 90px is ${field.offsetWidth}px`)
            // Not by its pixels: each platform draws a checkbox its own size. What let one
            // shrink to nothing was a least width of 0.
            if (getComputedStyle(tick).minWidth === '0px')
              throw new Error(`at ${scale} a checkbox may shrink to nothing`)
            // Nor may it be as wide as its line, as a text field is (#5805).
            if (tick.offsetWidth > 60)
              throw new Error(
                `at ${scale} a checkbox is ${tick.offsetWidth}px wide`
              )
            const { scroller } = page as unknown as { scroller: HTMLElement }
            const over = scroller.scrollWidth - scroller.clientWidth
            if (over > 1)
              throw new Error(`at ${scale} the page slides ${over}px sideways`)
          }
        } finally {
          if (before) root.style.setProperty('--tosi-text-scale', before)
          else root.style.removeProperty('--tosi-text-scale')
          holder.remove()
        }
      },
    ],
    [
      // tosijs-ui puts its select's own padding (8px a side, on its :host) in a stylesheet when the
      // first select connects, after the look's: a rule as specific as it lost on order, and the
      // select's text sat against a pill's curve (the 0.9.0 review). The look's must win whatever
      // the order. This is the app's first select, so its stylesheet comes last, as in an app.
      "a select connected after the look (with icons or without) takes the look's button padding",
      async () => {
        // One showing no icons and one showing them (tosijs-ui 1.20.11 starts the icon at a
        // variable of its own): both start where the look's buttons do.
        const plain = tosiSelect({ options: ['One', 'Two'], value: 'One' })
        const withIcons = tosiSelect({
          showIcon: true,
          options: [{ caption: 'One', value: 'one', icon: 'star' }],
          value: 'one',
        })
        document.body.append(plain, withIcons)
        try {
          // Styles are worked out when read: no frame to wait for (a hidden window has none).
          await Promise.resolve()
          const want = parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(
              '--app-button-padding'
            )
          )
          for (const [select, which] of [
            [plain, 'a select'],
            [withIcons, 'a select showing icons'],
          ] as const) {
            const button = select.querySelector('button')
            if (!button) throw new Error(`${which} drew no button`)
            const got = parseFloat(getComputedStyle(button).paddingInlineStart)
            if (!(want > 8) || got !== want)
              throw new Error(
                `${which} starts ${got}px in, not at the look's ${want}px`
              )
          }
        } finally {
          plain.remove()
          withIcons.remove()
        }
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
      'a pop takes its page off at once, and history follows when it lands',
      async () => {
        // Viivat (board #5336): the page went only when the Back landed, so a tab shown before
        // then had history taken for it, the page stayed, and history went a step too far.
        const stack = [
          ...document.querySelectorAll<any>('tosi-tab-bar > tosi-nav-stack'),
        ].find((each) => !each.closest('[inert]'))
        if (!stack) throw new Error('no shown stack')
        const before = JSON.stringify(history.state)
        const count = stack.standing.length
        stack.push(tosiPage({ heading: 'Pushed' }))
        if (stack.standing.length !== count + 1)
          throw new Error('the push added no page')
        const back = popped()
        stack.pop()
        if (stack.standing.length !== count)
          throw new Error(
            `${stack.standing.length} pages right after pop, not ${count}`
          )
        await back
        if (JSON.stringify(history.state) !== before)
          throw new Error(`history is at ${JSON.stringify(history.state)}`)
      },
    ],
    [
      'a cover is a step in history: Back closes it, and so does its own close, going back',
      async () => {
        // Viivat (board #5322): a sheet or a code shown full screen, which Back should close
        // and whose own close should leave no entry behind.
        const before = JSON.stringify(history.state)
        const sheet = document.createElement('div')
        let closed = 0
        openCover(sheet, { onClose: () => closed++ })
        if (!sheet.isConnected) throw new Error('the cover was not shown')
        const back = popped()
        history.back()
        await back
        if (closed !== 1 || sheet.isConnected)
          throw new Error(
            `after Back: onClose ${closed} times, ${
              sheet.isConnected ? 'still shown' : 'gone'
            }`
          )
        const close = openCover(sheet, { onClose: () => closed++ })
        const closing = popped()
        close()
        await closing
        if (closed !== 2 || sheet.isConnected)
          throw new Error(
            `after its close: onClose ${closed} times, ${
              sheet.isConnected ? 'still shown' : 'gone'
            }`
          )
        if (JSON.stringify(history.state) !== before)
          throw new Error(`history is at ${JSON.stringify(history.state)}`)
      },
    ],
    [
      'Back with two covers open closes only the top one, and history stays in step after',
      async () => {
        // The 0.7.0 review: Back onto a cover still open set the stack's place in history from
        // the page's depth, so the next push and pop left history a step off.
        const before = JSON.stringify(history.state)
        const [under, over] = [
          document.createElement('div'),
          document.createElement('div'),
        ]
        const closed: string[] = []
        openCover(under, { onClose: () => closed.push('under') })
        openCover(over, { onClose: () => closed.push('over') })
        const back = popped()
        history.back()
        await back
        if (closed.join() !== 'over' || !under.isConnected)
          throw new Error(`Back closed ${closed.join(', ') || 'nothing'}`)
        const closing = popped()
        closeCover()
        await closing
        if (closed.join() !== 'over,under')
          throw new Error(`its own close closed ${closed.join(', ')}`)
        const stack = [
          ...document.querySelectorAll<any>('tosi-tab-bar > tosi-nav-stack'),
        ].find((each) => !each.closest('[inert]'))
        stack.push(tosiPage({ heading: 'Pushed' }))
        const popping = popped()
        stack.pop()
        await popping
        if (JSON.stringify(history.state) !== before)
          throw new Error(`history is at ${JSON.stringify(history.state)}`)
      },
    ],
    [
      'a stack out of sight pops at once, so a tab bar showing it next finds history at its depth',
      async () => {
        // Viivat (board #5327): popped to its root while another tab showed, the stack kept
        // its page through a slide nobody saw, and the tab bar, showing it meanwhile, counted
        // that page and put history a page deep, so the next Back did nothing.
        const holder = document.createElement('div')
        holder.inert = true
        Object.assign(holder.style, {
          position: 'fixed',
          left: '-2000px',
          top: '0',
          width: '400px',
          height: '600px',
        })
        const stack = tosiNavStack(tosiPage({ heading: 'Root' }))
        holder.append(stack)
        document.body.append(holder)
        try {
          stack.push(tosiPage({ heading: 'Pushed' }))
          stack.push(tosiPage({ heading: 'Pushed again' }))
          stack.popToRoot()
          if (stack.pages.length !== 1)
            throw new Error(`${stack.pages.length} pages right after popToRoot`)
          stack.push(tosiPage({ heading: 'Pushed' }))
          stack.pop()
          if (stack.pages.length !== 1)
            throw new Error(`${stack.pages.length} pages right after pop`)
        } finally {
          holder.remove()
        }
      },
    ],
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
      "a menu's text reads on its surface in every mode: light, dark and high contrast",
      async () => {
        // tosijs-ui's menu took its surface from the theme and its text from nowhere (#222),
        // so in dark mode it was near-black on near-black (tosijs-ui #4813): the look sets it.
        const pixel = document
          .createElement('canvas')
          .getContext('2d', { willReadFrequently: true })!
        // A colour as the screen shows it: each layer drawn over the one under it.
        const paint = (...layers: string[]) => {
          pixel.clearRect(0, 0, 1, 1)
          for (const layer of layers) {
            pixel.fillStyle = layer
            pixel.fillRect(0, 0, 1, 1)
          }
          return [...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)]
        }
        const luminance = (rgb: number[]) => {
          const [r, g, b] = rgb.map((c) => {
            c /= 255
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const contrast = (a: number[], b: number[]) => {
          const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
          return (hi + 0.05) / (lo + 0.05)
        }
        const target = document.createElement('button')
        target.textContent = 'Menu'
        Object.assign(target.style, {
          position: 'fixed',
          left: '8px',
          top: '8px',
        })
        document.body.append(target)
        // The page follows the system's mode in CSS, so each mode is the look's own theme
        // again, under classes on the body, whatever mode the device is in.
        const theme = appliedTheme()
        if (theme == null) throw new Error('the page has no look')
        applyThemePreset(theme, {
          id: 'catalog-check-modes',
          scheme: 'classes',
          root: false,
          selectors: {
            light: 'body.check-mode',
            dark: 'body.check-mode.check-dark',
            highContrast: 'body.check-mode.check-contrast',
            darkHighContrast: 'body.check-mode.check-dark.check-contrast',
          },
        })
        const poor: string[] = []
        try {
          for (const mode of [
            ['light'],
            ['dark'],
            ['contrast'],
            ['dark', 'contrast'],
          ]) {
            document.body.classList.remove('check-dark', 'check-contrast')
            document.body.classList.add(
              'check-mode',
              ...mode.filter((m) => m !== 'light').map((m) => `check-${m}`)
            )
            popMenu({
              target,
              menuItems: [
                { caption: 'Favourite', action() {} },
                { caption: 'Unfollow', action() {} },
              ],
            })
            await new Promise((done) => setTimeout(done, 100))
            const menus = document.querySelectorAll<HTMLElement>('.tosi-menu')
            const menu = menus[menus.length - 1]
            const item = menu?.querySelector<HTMLElement>('[role="menuitem"]')
            if (item == null) throw new Error('popMenu drew no item')
            const under =
              getComputedStyle(document.body)
                .getPropertyValue('--tosi-bg')
                .trim() || (mode.includes('dark') ? 'black' : 'white')
            const ratio = contrast(
              paint(under, getComputedStyle(item).color),
              paint(
                under,
                getComputedStyle(menu).backgroundColor,
                getComputedStyle(item).backgroundColor
              )
            )
            removeLastMenu(0)
            if (ratio < 4.5)
              poor.push(`${mode.join(' + ')} ${ratio.toFixed(1)}:1`)
          }
        } finally {
          document.body.classList.remove(
            'check-mode',
            'check-dark',
            'check-contrast'
          )
          document.getElementById('catalog-check-modes')?.remove()
          target.remove()
        }
        if (poor.length)
          throw new Error(
            `a menu item's text is under 4.5:1 on its surface in ${poor.join(
              ', '
            )}`
          )
      },
    ],
    [
      "at the largest text a menu's words wrap in full, and stay on the screen",
      async () => {
        const root = document.documentElement
        const before = root.style.getPropertyValue('--tosi-text-scale')
        const target = document.createElement('button')
        target.textContent = 'Menu'
        Object.assign(target.style, {
          position: 'fixed',
          left: '8px',
          top: '8px',
        })
        document.body.append(target)
        try {
          root.style.setProperty('--tosi-text-scale', '3.12')
          await Promise.resolve()
          popMenu({
            target,
            // More than one line of it, however wide the window: a letter here is 20px or more.
            menuItems: [
              {
                caption: 'Remove this one '.repeat(
                  Math.ceil(innerWidth / 300) + 1
                ),
                action() {},
              },
            ],
          })
          await new Promise((done) => setTimeout(done, 100))
          const words = [
            ...document.querySelectorAll<HTMLElement>(
              '.tosi-menu [role="menuitem"] > span'
            ),
          ].find((each) => each.textContent!.includes('Remove'))
          if (words == null) throw new Error('popMenu drew no words')
          const line = parseFloat(getComputedStyle(words).lineHeight)
          const box = words.getBoundingClientRect()
          if (box.height < line * 1.9)
            throw new Error(`its words are on one line (${box.height}px)`)
          if (words.scrollWidth > words.clientWidth + 1)
            throw new Error('its words are cut off')
          if (box.left < 0 || box.right > innerWidth)
            throw new Error(`it goes from ${box.left} to ${box.right}px`)
        } finally {
          removeLastMenu(0)
          if (before) root.style.setProperty('--tosi-text-scale', before)
          else root.style.removeProperty('--tosi-text-scale')
          target.remove()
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
          // The row's own button still does the row's own thing, once the moment after an
          // action has passed: no row takes a tap for 700 ms after one (list.ts, run: on an
          // iPhone the click lands on the row that moved under the finger). Tapped 100 ms
          // after, it was rightly ignored (#5121).
          await new Promise((done) => setTimeout(done, 800))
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
      // iOS's WebKit has no CSS scroll anchoring (measured 2026-12-20: 100 px added above what
      // was on screen, the page did not move), so a line arriving late above the reader's place
      // jumped the page under their finger: one app's settings, opened at launch and scrolled.
      // The page anchors itself where the browser does not (ui/controls/anchor.ts).
      'a page keeps what is on screen in place when something above it grows or shrinks',
      async () => {
        needsDrawing()
        const blocks = Array.from({ length: 40 }, (_, i) => {
          const block = document.createElement('div')
          block.style.height = '60px'
          block.textContent = `block ${i}`
          return block
        })
        const body = document.createElement('div')
        body.append(...blocks)
        const { page, holder } = holdPage(body)
        try {
          await frames(2)
          const scroller = page.scroller
          scroller.scrollTop = 900
          await frames(2)
          const tried: string[] = []
          for (const [what, change, want] of [
            [
              'a block above grows by 100',
              () => (blocks[2].style.height = '160px'),
              100,
            ],
            ['a block above is taken away', () => blocks[5].remove(), -60],
            [
              'a block below the screen grows',
              () => (blocks[35].style.height = '160px'),
              0,
            ],
          ] as [string, () => void, number][]) {
            const at = scroller.scrollTop
            change()
            await frames(3)
            const moved = scroller.scrollTop - at
            if (Math.abs(moved - want) > 1)
              tried.push(`${what}: the page scrolled ${moved} px, not ${want}`)
          }
          scroller.scrollTop = 0
          await frames(2)
          blocks[0].style.height = '120px'
          await frames(3)
          if (scroller.scrollTop !== 0)
            tried.push(
              `at the top, a block that grew scrolled the page to ${scroller.scrollTop}`
            )
          if (tried.length > 0) throw new Error(tried.join('; '))
        } finally {
          holder.remove()
        }
      },
    ],
    [
      // The 0.8.2 review: the anchor walk went into a box that scrolls itself, so the next resize
      // anywhere moved the page by however far the reader had scrolled that box (-300 for 300).
      'a box that scrolls by itself is anchored as a whole: scrolling inside it never moves the page later',
      async () => {
        needsDrawing()
        const body = document.createElement('div')
        const blocks = Array.from({ length: 30 }, (_, i) => {
          const block = document.createElement('div')
          block.style.height = '60px'
          block.textContent = `block ${i}`
          return block
        })
        const box = document.createElement('div')
        Object.assign(box.style, { height: '500px', overflowY: 'auto' })
        box.append(
          ...Array.from({ length: 30 }, (_, i) => {
            const inner = document.createElement('div')
            inner.style.height = '60px'
            inner.textContent = `inside ${i}`
            return inner
          })
        )
        blocks[10].replaceWith(box)
        body.append(...blocks.slice(0, 10), box, ...blocks.slice(11))
        const { page, holder } = holdPage(body)
        try {
          await frames(2)
          const scroller = page.scroller
          // The box cut by the top edge, then scrolled inside.
          scroller.scrollTop +=
            box.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top +
            100
          await frames(2)
          box.scrollTop = 300
          await frames(2)
          const at = scroller.scrollTop
          blocks[25].style.height = '200px'
          await frames(3)
          const moved = scroller.scrollTop - at
          if (moved !== 0)
            throw new Error(
              `a block below the screen grew, and the page scrolled ${moved} px`
            )
        } finally {
          holder.remove()
        }
      },
    ],
    [
      // The 0.8.2 review: a tosijs virtual list spreads its estimate error over the scroll up by
      // resizing its top spacer, deliberately without writing scrollTop (which kills momentum on
      // iOS). The page anchors to the list as a whole, so the list's own moves write nothing.
      'a virtual list of rows of mixed heights, scrolled from deep down back to its top: the page moves itself not once, and the list reaches its top',
      async () => {
        needsDrawing()
        const { anchorRows } = tosi({
          anchorRows: Array.from({ length: 400 }, (_, i) => ({
            id: `r${i}`,
            title: `Row ${i}`,
            detail:
              i % 3 === 0
                ? 'A longer line, which wraps onto a second line and a third in a column as narrow as this one is'
                : '',
          })),
        })
        const list = tosiList(
          ...anchorRows.tosi.listBinding(
            (_, item) => row({ title: item.title, subtitle: item.detail }),
            {
              idPath: 'id',
              virtual: {
                height: rowHeight(true),
                minHeight: rowHeight(true, 1),
                scrollContainer: 'window',
              },
            }
          )
        )
        const { page, holder } = holdPage(list)
        let moves = 0
        const counted = () => moves++
        try {
          await frames(3)
          const scroller = page.scroller
          scroller.addEventListener('anchor', counted)
          scroller.scrollTop = scroller.scrollHeight
          await frames(5)
          for (let i = 0; i < 2000 && scroller.scrollTop > 0; i++) {
            scroller.scrollTop = Math.max(0, scroller.scrollTop - 40)
            await frames(1)
          }
          await frames(5)
          const first = list.querySelector(
            ':scope > :not(.virtual-list-padding)'
          )
          const listTop = list.getBoundingClientRect().top
          const offset =
            first == null
              ? NaN
              : Math.round(first.getBoundingClientRect().top - listTop)
          const problems = [
            ...(moves > 0
              ? [`the page moved itself ${moves} times while the list spread`]
              : []),
            ...(scroller.scrollTop !== 0
              ? [`it stopped at ${scroller.scrollTop}, not the top`]
              : []),
            ...(first?.textContent?.includes('Row 0') !== true
              ? [`the first row there is "${first?.textContent?.slice(0, 20)}"`]
              : []),
            ...(Math.abs(offset) > 1
              ? [`the first row sits ${offset} px into the list`]
              : []),
          ]
          if (problems.length > 0) throw new Error(problems.join('; '))
        } finally {
          page.scroller.removeEventListener('anchor', counted)
          holder.remove()
        }
      },
    ],
    [
      // The owner, 2 January 2027: a field took the softer colour of the label around it, which in the
      // dark was its placeholder's own grey. A setting's row had its own rule for it (the 0.17.1 review).
      'what is typed in a field, a setting of text, or a dropdown is the colour of the text, and a placeholder is pale and slanted',
      async () => {
        const holder = document.createElement('div')
        holder.className = 'muted'
        holder.inert = true
        Object.assign(holder.style, { position: 'fixed', left: '-2000px' })
        const plain = document.createElement('span')
        plain.style.color = 'var(--app-text)'
        const hint = document.createElement('span')
        hint.style.color = 'var(--app-hint)'
        const typed = ['input', 'textarea', 'select'].map((tag) =>
          document.createElement(tag)
        )
        const setting = document.createElement('input')
        setting.className = 'tosi-row-field'
        holder.append(
          plain,
          hint,
          ...typed,
          tosiList(row({ title: 'Nickname', value: setting }))
        )
        document.body.append(holder)
        try {
          const color = (el: Element) => getComputedStyle(el).color
          const wrong = [...typed, setting]
            .filter((el) => color(el) !== color(plain))
            .map(
              (el) => `${el.className || el.tagName.toLowerCase()} ${color(el)}`
            )
          if (wrong.length > 0)
            throw new Error(`not ${color(plain)}: ${wrong.join(', ')}`)
          if (color(hint) === color(plain))
            throw new Error(`a placeholder is ${color(hint)} too`)
          // The rule as the engine took it: an older WebKit answers for a placeholder's style with the
          // field's own, and draws it right.
          const rules = [...document.styleSheets].flatMap((sheet) => [
            ...sheet.cssRules,
          ])
          const slanted = rules.some(
            (rule) =>
              rule instanceof CSSStyleRule &&
              rule.selectorText.includes('::placeholder') &&
              rule.style.fontStyle === 'italic'
          )
          if (!slanted) throw new Error('a placeholder is not slanted')
          // For whoever asks for more contrast (an iPhone's Increase Contrast, seen to reach the page).
          const clearer = rules.some(
            (rule) =>
              rule instanceof CSSMediaRule &&
              rule.conditionText.includes('prefers-contrast: more') &&
              rule.cssText.includes('--app-hint: var(--app-hint-clear)')
          )
          if (!clearer)
            throw new Error(
              'a placeholder is as pale when contrast is asked for'
            )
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
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        run(),
        new Promise((_, fail) => {
          timer = setTimeout(
            () => fail(new Error(`no answer in ${CASE_LIMIT / 1000} s`)),
            CASE_LIMIT
          )
        }),
      ])
      report.push({ name, outcome: 'passed' })
    } catch (error) {
      if (error instanceof Skip)
        report.push({ name, outcome: 'skipped', error: error.message })
      else
        report.push({
          name,
          outcome: 'failed',
          error: (error as Error).message,
        })
    } finally {
      clearTimeout(timer)
    }
  }
  return report
}
