/*
  <tosi-nav-stack>: pages pushed on top of one another, as iOS's navigation controller and
  Android's navigation host do. Only the top page is shown; the ones below keep their place.

  `push(page)` adds a page, `pop()` takes the top one off, `popToRoot()` all but the first.
  The motion is the look's (./nav-style.ts):

  - iOS: the page slides in from the right edge over the one below, which drifts left and
    dims; a drag from the left edge takes it off again, following the finger.
  - Material: the pages pass each other with a short slide and a fade (the shared X axis).
  - plain, or when the player asks for reduced motion: a fade.

  Every push is a history entry, so "back" means one thing everywhere: Android's back button
  and gesture (the shell goes back in the page's history before it leaves the app), a
  browser's back, the edge swipe and the page's own back button all go back in history, and
  the stack pops when history says so. With several stacks (a tab bar) the shown one owns the
  history: `syncHistory()` brings history to it when another is shown.

  Push from a tap's handler (or soon after one). Chromium skips, for Back, history entries a
  page made without a tap (its history intervention, against pages that trap Back), so on
  Android a page pushed by a timer alone would be passed over by Back.
*/
import { ElementCreator, withAttributes } from 'tosijs'
import { navStyle, reducedMotion } from './nav-style'

type Page = HTMLElement & {
  heading?: string
  hasBack?: boolean
  back?: string
  scroller?: HTMLElement
}

const stacks = new Set<TosiNavStack>()
// The history entries pushed above the page's own: the shown stack's depth.
let depth = 0
// Popstates that come from this module's own history.go(), to let pass.
let ignoring = 0

const shown = (stack: HTMLElement) =>
  stack.isConnected && stack.getClientRects().length > 0 && !stack.closest('[inert]')

const shownStack = () => [...stacks].find(shown)

// Brings history to the shown stack's depth: a tab bar calls it after showing another tab.
export function syncHistory(): void {
  const stack = shownStack()
  if (!stack) return
  const wanted = stack.pages.length - 1
  if (wanted < depth) {
    ignoring++
    history.go(wanted - depth)
  } else
    for (let entry = depth + 1; entry <= wanted; entry++)
      history.pushState({ tosiNav: entry }, '')
  depth = wanted
}

addEventListener('popstate', (event: PopStateEvent) => {
  if (ignoring > 0) {
    ignoring--
    return
  }
  const to = (event.state?.tosiNav as number | undefined) ?? 0
  const stack = shownStack()
  if (!stack) return
  const top = stack.pages.length - 1
  if (to > top) {
    // Forward, past what the stack has: the pages are gone, so history goes back to it.
    ignoring++
    history.go(top - to)
    depth = top
    return
  }
  depth = to
  stack.popTo(to)
})

export class TosiNavStack extends withAttributes({
  // Reflected from the look, for the styles below.
  navStyle: '',
})<{}> {
  static preferredTagName = 'tosi-nav-stack'

  content = null
  private swiped: Page | null = null
  private busy: Promise<void> = Promise.resolve()

  get pages(): Page[] {
    return [...this.children].filter(
      (child) => !child.classList.contains('tosi-nav-edge')
    ) as Page[]
  }

  get top(): Page | undefined {
    return this.pages.at(-1)
  }

  push(page: Page): void {
    const below = this.top
    if (below) {
      page.hasBack = true
      page.back = below.heading ?? ''
    }
    this.insertBefore(page, this.edge)
    if (shown(this)) {
      depth = this.pages.length - 1
      history.pushState({ tosiNav: depth }, '')
    }
    if (below) this.queue(() => this.move(page, below, true))
  }

  // Back: through history when this stack owns it, so history and the stack agree.
  pop(): void {
    if (this.pages.length < 2) return
    if (shown(this) && depth === this.pages.length - 1) history.back()
    else this.popTo(this.pages.length - 2)
  }

  popToRoot(): void {
    const over = this.pages.length - 1
    if (over < 1) return
    if (shown(this) && depth === over) {
      // One step back in history for all of them, as Android pops a tab to its start.
      history.go(-over)
    } else this.popTo(0)
  }

  // Takes pages off until `to` is the top: the visible one moves, the rest just go.
  popTo(to: number): void {
    const pages = this.pages
    if (to >= pages.length - 1) return
    const top = pages.at(-1)!
    for (const page of pages.slice(to + 1, -1)) page.remove()
    const below = pages[to]
    if (this.swiped === top) {
      this.swiped = null
      top.remove()
      this.cover()
      return
    }
    this.queue(async () => {
      await this.move(below, top, false)
      top.remove()
    })
  }

  private queue(step: () => Promise<void>): void {
    this.busy = this.busy.then(step, step).then(() => this.cover())
  }

  // Only the top page is visible and reachable; the rest keep their layout and place.
  private cover(): void {
    const pages = this.pages
    pages.forEach((page, index) => {
      const covered = index < pages.length - 1
      page.toggleAttribute('covered', covered)
      page.inert = covered
    })
    this.edge.hidden = !(this.navStyle === 'ios' && pages.length > 1)
  }

  // One page replaces another, forward (a push) or back (a pop).
  private async move(incoming: Page, outgoing: Page, forward: boolean) {
    incoming.removeAttribute('covered')
    outgoing.removeAttribute('covered')
    const style = reducedMotion() ? 'fade' : navStyle(this)
    const top = forward ? incoming : outgoing
    const under = forward ? outgoing : incoming
    let animations: Animation[]
    if (style === 'ios') {
      const timing = {
        duration: 420,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
        fill: 'both' as const,
      }
      const shadow = '-8px 0 24px #00000026'
      const onTop = [
        { transform: 'translateX(100%)', boxShadow: shadow },
        { transform: 'translateX(0)', boxShadow: shadow },
      ]
      const beneath = [
        { transform: 'translateX(-30%)', filter: 'brightness(0.92)' },
        { transform: 'translateX(0)', filter: 'brightness(1)' },
      ]
      if (forward) beneath.reverse()
      else onTop.reverse()
      animations = [top.animate(onTop, timing), under.animate(beneath, timing)]
    } else if (style === 'material') {
      const timing = {
        duration: 300,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'both' as const,
      }
      const shift = forward ? 30 : -30
      animations = [
        incoming.animate(
          [
            { transform: `translateX(${shift}px)`, opacity: 0 },
            { opacity: 0, offset: 0.3 },
            { transform: 'translateX(0)', opacity: 1 },
          ],
          timing
        ),
        outgoing.animate(
          [
            { transform: 'translateX(0)', opacity: 1 },
            { opacity: 0, offset: 0.3 },
            { transform: `translateX(${-shift}px)`, opacity: 0 },
          ],
          timing
        ),
      ]
    } else {
      const timing = { duration: 200, easing: 'ease', fill: 'both' as const }
      animations = [
        incoming.animate([{ opacity: 0 }, { opacity: 1 }], timing),
        outgoing.animate([{ opacity: 1 }, { opacity: 0 }], timing),
      ]
    }
    await Promise.all(animations.map((animation) => animation.finished))
    animations.forEach((animation) => animation.cancel())
  }

  // iOS: a drag from the left edge. A strip along the edge, below the bar, takes it, so the
  // content keeps its own horizontal gestures.
  private edge = Object.assign(document.createElement('div'), {
    className: 'tosi-nav-edge',
    hidden: true,
  })

  private dragFrom(event: PointerEvent) {
    const pages = this.pages
    if (pages.length < 2) return
    const top = pages.at(-1)!
    const under = pages.at(-2)!
    const width = this.offsetWidth
    const startX = event.clientX
    const startY = event.clientY
    let decided = false
    let last = { x: startX, t: event.timeStamp }
    let speed = 0
    let progress = 0
    const place = () => {
      top.style.transform = `translateX(${progress * 100}%)`
      top.style.boxShadow = '-8px 0 24px #00000026'
      under.style.transform = `translateX(${(progress - 1) * 30}%)`
      under.style.filter = `brightness(${0.92 + 0.08 * progress})`
    }
    const move = (moved: PointerEvent) => {
      const dx = moved.clientX - startX
      if (!decided) {
        if (Math.abs(moved.clientY - startY) > 10 && Math.abs(dx) < 10)
          return end()
        if (dx < 8) return
        decided = true
        under.removeAttribute('covered')
      }
      const dt = Math.max(1, moved.timeStamp - last.t)
      speed = (moved.clientX - last.x) / dt
      last = { x: moved.clientX, t: moved.timeStamp }
      progress = Math.min(1, Math.max(0, dx / width))
      place()
    }
    const clear = () => {
      for (const page of [top, under]) {
        page.style.transform = ''
        page.style.boxShadow = ''
        page.style.filter = ''
      }
    }
    const end = async (released?: PointerEvent) => {
      this.edge.removeEventListener('pointermove', move)
      this.edge.removeEventListener('pointerup', end)
      this.edge.removeEventListener('pointercancel', cancel)
      if (!decided) return
      const done = released != null && (progress > 0.5 || speed > 0.35)
      const timing = {
        duration: 260 * (done ? 1 - progress : progress) + 80,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        fill: 'forwards' as const,
      }
      const to = done ? 1 : 0
      await Promise.all([
        top.animate({ transform: `translateX(${to * 100}%)` }, timing).finished,
        under.animate(
          {
            transform: `translateX(${(to - 1) * 30}%)`,
            filter: `brightness(${0.92 + 0.08 * to})`,
          },
          timing
        ).finished,
      ])
      top.getAnimations().forEach((animation) => animation.cancel())
      under.getAnimations().forEach((animation) => animation.cancel())
      clear()
      if (done) {
        top.style.visibility = 'hidden'
        this.swiped = top
        this.pop()
      } else this.cover()
    }
    const cancel = () => end()
    // Captured from the start: a mouse, unlike a finger, is not captured by the browser, and
    // its first move may already be past the strip.
    this.edge.setPointerCapture(event.pointerId)
    this.edge.addEventListener('pointermove', move)
    this.edge.addEventListener('pointerup', end)
    this.edge.addEventListener('pointercancel', cancel)
  }

  connectedCallback(): void {
    super.connectedCallback()
    stacks.add(this)
    if (!this.edge.isConnected) {
      this.edge.addEventListener('pointerdown', (event) =>
        this.dragFrom(event)
      )
      this.append(this.edge)
    }
    this.addEventListener('back', this.handleBack)
    this.queueRender()
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    stacks.delete(this)
    this.removeEventListener('back', this.handleBack)
  }

  private handleBack = (event: Event) => {
    event.stopPropagation()
    this.pop()
  }

  render(): void {
    super.render()
    const style = navStyle(this)
    if (this.navStyle !== style) this.navStyle = style
    this.cover()
  }

  static lightStyleSpec = {
    ':host': {
      position: 'absolute',
      inset: '0',
      display: 'block',
      overflow: 'hidden',
    },
    ':host > [covered]': { visibility: 'hidden' },
    ':host > .tosi-nav-edge': {
      position: 'absolute',
      zIndex: '3',
      left: '0',
      width: '20px',
      top: 'calc(64px + max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)))',
      bottom: '0',
      touchAction: 'none',
    },
    ':host > .tosi-nav-edge[hidden]': { display: 'none' },
  }
}

export const tosiNavStack =
  TosiNavStack.elementCreator() as ElementCreator<TosiNavStack>
