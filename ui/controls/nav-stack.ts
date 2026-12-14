/*#
# tosi-nav-stack and covers

  `<tosi-nav-stack>`: pages pushed on top of one another, as iOS's navigation controller and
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

  Columns. `columns` (1 unless set) is the most pages the stack shows side by side, as
  iPadOS's split view, the Mac's sidebar and Material's list-detail layout do, and it shows as
  many as fit: each column but the last is `column-width` wide (0, the default, is the look's:
  320px on iOS, 360 on Material) and the last needs `detail-width` (400). So a phone held
  upright shows one page at a time, pushed, and the same app turned sideways, on an iPad or in
  a wide Mac window keeps its list beside what was chosen from it. The stack is the same in
  every layout: page 0 in the first column, page 1 in the second, and the last column shows
  the top of the rest, with a back button once it holds more than one. Rotating or resizing
  lays out the same pages again, and history and Back are as with one column.

  `push(page, { from })` says what opened the page: the tap's target (`event.target`: tosijs
  hands every handler events from the body, so `currentTarget` is not the row), or the row. A push from a page
  that is not the top (a list beside its detail) replaces what was beyond that page instead
  of piling on, and while the page shows beside it the row is marked `aria-current` (the list
  draws it as chosen). `shownColumns` is how many show now, and the stack sends `columns` when
  that changes; `empty` is the panel where no page is yet, for the app to put a word in.

  Going back, the page a pop returns to is sent `uncover` (its `detail` the page leaving)
  before it shows: as the pop starts, or as an edge swipe starts to show it. A list can bring
  back into view the row the leaving page was about, as iOS's lists do.

  Covers. What shows over everything rather than in a stack (a code shown to a customer, a
  sheet, a lightbox) is a step in history as a page is: `openCover(element, { onClose })` adds
  it to the page (unless it is there already) and an entry to history; Back, Android's back or
  `closeCover(element)` (the top cover when none is named) goes back past that entry, and the
  cover closes as history gets there: it is taken out again and `onClose` is called. A cover
  opened over another closes before it. Pushing a page, popping one, or showing another tab
  closes every cover first. A reload on a cover's entry, or Forward to one already closed, goes
  back past it. How it looks is the app's (position: fixed, inset: 0, a z-index over the tab
  bar).
*/
import { ElementCreator, getListItem, withAttributes } from 'tosijs'
import { navStyle, reducedMotion, drawNow } from './nav-style'

type Page = HTMLElement & {
  heading?: string
  hasBack?: boolean
  back?: string
  scroller?: HTMLElement
}

// What a tap was in that shows as chosen: a list row, a button, a link.
const CHOOSABLE = '.tosi-row, button, a, [role="option"]'

// Each column but the last, by look, unless the stack says.
const COLUMN_WIDTH = { ios: 320, material: 360, plain: 320 }

const stacks = new Set<TosiNavStack>()
// The shown stack's depth in history (entries above the root's) once the moves queued land.
let depth = 0
// Where history will be once the moves queued land: entries above the root's, covers included.
let at = 0

/*
  History moves one at a time. A traversal (history.go) lands later, in a popstate: an entry pushed,
  or another traversal started, before it has landed acts on the wrong entry, and two traversals in
  flight were taken for each other (Viivat, board #5336: a pop's Back was still on its way when a
  tab bar showed another tab, so the page stayed, and history went a step too far, out of the app).
  So each move waits for the one before it. A pop takes its page off at once, and history follows:
  the landing of the module's own traversal does nothing more than close the covers above it.
*/
type Move = { push: Record<string, unknown> } | { go: number }
const moves: Move[] = []
let travelling: { timer: ReturnType<typeof setTimeout> } | null = null
// Pages on their way out (a pop's slide): in the stack until it ends, no longer counted in it.
const leaving = new WeakSet<Element>()

function move(next: Move, first = false): void {
  if (first) moves.unshift(next)
  else moves.push(next)
  advance()
}

function advance(): void {
  while (travelling == null && moves.length > 0) {
    const next = moves.shift()!
    if ('push' in next) history.pushState(next.push, '')
    else if (next.go !== 0) {
      // A traversal that never lands (nothing that far back) mustn't hold up the rest.
      const timer = setTimeout(() => {
        travelling = null
        advance()
      }, 1500)
      travelling = { timer }
      history.go(next.go)
    }
  }
}

/*
  Loaded on an entry this module pushed (a reload on a pushed page, or a return to the app from
  another site): the pages it counted are gone and the page has only its root, so history goes
  back to the root's entry. The entries ahead of it are dead, and going forward to one goes back
  again (popstate, below). Left alone, the next push wrote a second entry of the same depth and
  Back landed on the first, doing nothing (Viivat, board #5321).
*/
const loaded = history.state as { tosiNav?: unknown; tosiAt?: unknown } | null
// A cover's entry says how far above the root's it is (tosiAt); a page's, its depth.
const loadedAt = loaded?.tosiAt ?? loaded?.tosiNav
if (typeof loadedAt === 'number' && loadedAt > 0) move({ go: -loadedAt })

// The covers open, the last on top, each with an entry in history above the stack's.
type Cover = {
  id: number
  element: HTMLElement
  onClose?: () => void
  added: boolean
}
const covers: Cover[] = []
let coverIds = 0

// Shows `element` over everything as a step in history (Covers, above). Returns what closes it.
export function openCover(
  element: HTMLElement,
  { onClose }: { onClose?: () => void } = {}
): () => void {
  const cover = {
    id: ++coverIds,
    element,
    onClose,
    added: !element.isConnected,
  }
  if (cover.added) document.body.append(element)
  covers.push(cover)
  at++
  move({ push: { tosiNav: depth, tosiCover: cover.id, tosiAt: at } })
  return () => closeCover(element)
}

// Closes a cover (the top one unless named), and any over it, and goes back past their entries.
export function closeCover(element?: HTMLElement): void {
  const index = element
    ? covers.findIndex((cover) => cover.element === element)
    : covers.length - 1
  if (index < 0) return
  const over = covers.length - index
  closeCoversAbove(index > 0 ? covers[index - 1].id : 0)
  at -= over
  move({ go: -over })
}

// Closes the covers whose entries are above the one history is at (`id`, or none: 0).
function closeCoversAbove(id: number): void {
  while (covers.length > 0 && covers[covers.length - 1].id > id) {
    const cover = covers.pop()!
    if (cover.added) cover.element.remove()
    cover.onClose?.()
  }
}

// The page a pop goes back to, told before it shows, with the page leaving.
const uncover = (page: Page, leaving: Page) =>
  page.dispatchEvent(new CustomEvent('uncover', { detail: leaving }))

const shown = (stack: HTMLElement) =>
  stack.isConnected &&
  stack.getClientRects().length > 0 &&
  !stack.closest('[inert]')

const shownStack = () => [...stacks].find(shown)

// Brings history to the shown stack's depth: a tab bar calls it after showing another tab.
export function syncHistory(): void {
  const stack = shownStack()
  if (stack) historyTo(stack.standing.length - 1)
}

// Every cover closed and back past its entry, then history `wanted` deep: back, or new entries.
function historyTo(wanted: number): void {
  if (covers.length > 0) {
    move({ go: depth - at })
    closeCoversAbove(0)
    at = depth
  }
  if (wanted < depth) move({ go: wanted - depth })
  else
    for (let entry = depth + 1; entry <= wanted; entry++)
      move({ push: { tosiNav: entry } })
  depth = at = wanted
}

addEventListener('popstate', (event: PopStateEvent) => {
  const arrived = travelling
  if (arrived) {
    clearTimeout(arrived.timer)
    travelling = null
  }
  const state = event.state as {
    tosiNav?: number
    tosiCover?: number
    tosiAt?: number
  } | null
  const cover = state?.tosiCover ?? 0
  closeCoversAbove(cover)
  if (cover > 0 && !covers.some((open) => open.id === cover)) {
    // A cover's entry with the cover gone (Forward to it after it closed): history goes back
    // past it, before anything else queued.
    at = (state?.tosiAt ?? 1) - 1
    move({ go: -1 }, true)
    return
  }
  if (arrived) return advance()
  // The listener's own Back or Forward (a browser's, Android's): the shown stack follows.
  const to = state?.tosiNav ?? 0
  const stack = shownStack()
  if (!stack) return advance()
  const top = stack.standing.length - 1
  if (to > top) {
    // Forward, past what the stack has: the pages are gone, so history goes back to it.
    depth = at = top
    move({ go: top - to }, true)
    return
  }
  // On a cover still open (Back from one over it), history is above the stack by the covers
  // under it: its entry says how far (tosiAt).
  depth = to
  at = state?.tosiAt ?? to
  stack.popTo(to)
  advance()
})

export class TosiNavStack extends withAttributes({
  columns: 1,
  columnWidth: 0,
  detailWidth: 400,
  // Reflected from the look, for the styles below.
  navStyle: '',
})<{}> {
  static preferredTagName = 'tosi-nav-stack'

  content = null
  private swiped: Page | null = null
  private busy: Promise<void> = Promise.resolve()
  private fits = 1
  // What opened each page: the element, and its item when it is a row of a list binding,
  // which may make the row's element again (a virtual list, scrolled away and back).
  private openers = new WeakMap<
    Page,
    { page: Page; element: Element; item: unknown }
  >()
  private marked = new Set<Element>()
  private resizer: ResizeObserver | null = null
  private rows: MutationObserver | null = null

  // Where the last column has no page yet: the app puts what it says in it.
  readonly empty = Object.assign(document.createElement('div'), {
    className: 'tosi-nav-empty',
    hidden: true,
  })

  get pages(): Page[] {
    return [...this.children].filter(
      (child) =>
        !child.classList.contains('tosi-nav-edge') &&
        !child.classList.contains('tosi-nav-empty')
    ) as Page[]
  }

  get top(): Page | undefined {
    return this.pages.at(-1)
  }

  // The pages that stay: all but one on its way out (a pop's slide), which history no longer counts.
  get standing(): Page[] {
    return this.pages.filter((page) => !leaving.has(page))
  }

  // How many columns show now.
  get shownColumns(): number {
    return this.fits
  }

  private get widthOfColumn(): number {
    return this.columnWidth || COLUMN_WIDTH[navStyle(this)]
  }

  // The column page `index` is in: its own, or the last, which shows the top of the rest.
  private columnOf(index: number): number {
    return Math.min(index, this.fits - 1)
  }

  push(page: Page, { from }: { from?: Element } = {}): void {
    let pages = this.standing
    const at = from ? pages.findIndex((shown) => shown.contains(from)) : -1
    if (from && at >= 0) {
      // The row, when it is from one: a swiping row's tap is on a button inside it (list.ts).
      const element =
        from.closest('.tosi-row') ?? from.closest(CHOOSABLE) ?? from
      this.openers.set(page, {
        page: pages[at],
        element,
        item: getListItem(element),
      })
    }
    if (at >= 0 && at < pages.length - 1) {
      // From a page beside the top: what was beyond it goes, and this takes its place.
      for (const stale of pages.slice(at + 1)) stale.remove()
      pages = pages.slice(0, at + 1)
    }
    const below = pages.at(-1)
    this.insertBefore(page, this.edge)
    if (shown(this)) historyTo(pages.length)
    this.layout()
    // It moves in over the page below when they share a column; with a column of its own
    // it is simply there, as a split view's detail is.
    if (
      below &&
      this.columnOf(pages.length) === this.columnOf(pages.length - 1)
    )
      this.queue(() => this.move(page, below, true))
  }

  // Back: the page goes at once, and when this stack owns history, history follows (past any
  // cover's entry too, which closes it), so the two agree whatever is shown when it lands (#5336).
  pop(): void {
    const to = this.standing.length - 2
    if (to < 0) return
    if (shown(this) && depth === to + 1) {
      closeCoversAbove(0)
      move({ go: to - at })
      depth = at = to
    }
    this.popTo(to)
  }

  popToRoot(): void {
    const over = this.standing.length - 1
    if (over < 1) return
    if (shown(this) && depth === over) {
      // One step back in history for all of them, as Android pops a tab to its start (and
      // past any cover's entry, which closes it).
      closeCoversAbove(0)
      move({ go: -at })
      depth = at = 0
    }
    this.popTo(0)
  }

  // Takes pages off until `to` is the top: the visible one moves, the rest just go.
  popTo(to: number): void {
    const pages = this.standing
    if (to >= pages.length - 1) return
    const top = pages.at(-1)!
    for (const page of pages.slice(to + 1, -1)) page.remove()
    const below = pages[to]
    // A swipe sent it as the page began to show.
    if (this.swiped !== top) uncover(below, top)
    if (this.swiped === top) {
      this.swiped = null
      top.remove()
      this.layout()
      return
    }
    // The page left beside it stays where it is. And out of sight (another tab's stack) there
    // is nothing to watch move, so the page goes at once: a tab bar showing this stack next
    // counts its pages, and a page still leaving put history a page deep (Viivat, board #5327).
    if (!shown(this) || this.columnOf(pages.length - 1) !== this.columnOf(to)) {
      top.remove()
      this.layout()
      return
    }
    leaving.add(top)
    this.queue(async () => {
      await this.move(below, top, false)
      top.remove()
    })
  }

  private queue(step: () => Promise<void>): void {
    this.busy = this.busy.then(step, step).then(() => this.layout())
  }

  // Marks what opened each page while the page it was in shows beside it, finding a list's
  // row again by its item when the list has made the row anew.
  private mark = () => {
    const leading = this.pages.slice(0, this.fits - 1)
    const marked = new Set<Element>()
    for (const page of this.pages) {
      const opener = this.openers.get(page)
      if (!opener || !leading.includes(opener.page)) continue
      if (!opener.element.isConnected && opener.item != null) {
        const again = [
          ...opener.page.querySelectorAll('.tosi-row'),
          ...opener.page.querySelectorAll(CHOOSABLE),
        ].find((element) => getListItem(element) === opener.item)
        if (again) opener.element = again
      }
      if (opener.page.contains(opener.element)) marked.add(opener.element)
    }
    for (const element of this.marked)
      if (!marked.has(element)) element.removeAttribute('aria-current')
    for (const element of marked)
      if (element.getAttribute('aria-current') !== 'true')
        element.setAttribute('aria-current', 'true')
    this.marked = marked
  }

  // How many columns fit: the most that leave the last its width.
  private measure = () => {
    const width = this.clientWidth
    // Hidden (another tab): it keeps its layout until it shows again.
    if (width === 0) return
    let fits = Math.max(1, Math.floor(this.columns))
    while (
      fits > 1 &&
      (fits - 1) * this.widthOfColumn + this.detailWidth > width
    )
      fits--
    if (fits === this.fits) return
    this.fits = fits
    this.layout()
    this.dispatchEvent(new Event('columns'))
  }

  // Each page in its column. In the last, only the top is visible and reachable; the rest
  // keep their layout and place.
  private layout(): void {
    const pages = this.pages
    const fits = this.fits
    const width = this.widthOfColumn
    const last = pages.length - 1
    pages.forEach((page, index) => {
      const column = this.columnOf(index)
      const leading = column < fits - 1
      const covered = index < last && !leading
      page.toggleAttribute('covered', covered)
      page.inert = covered
      page.toggleAttribute('leading', leading)
      // Beside another page (not at the screen's left edge): a page draws its title in its bar
      // there, never up the side of its column (./page.ts).
      page.toggleAttribute('beside', column > 0)
      const left = column * width
      page.style.left = fits > 1 ? `${left}px` : ''
      page.style.width =
        fits > 1 ? (leading ? `${width}px` : `calc(100% - ${left}px)`) : ''
      // Only a column at the screen's edge keeps clear of the safe area there.
      page.style.setProperty('--tosi-inset-left', column > 0 ? '0px' : '')
      page.style.setProperty('--tosi-inset-right', leading ? '0px' : '')
      const hasBack = index > fits - 1
      if (page.hasBack !== hasBack) page.hasBack = hasBack
      const back = index > 0 ? pages[index - 1].heading ?? '' : ''
      if (page.back !== back) page.back = back
    })
    this.mark()
    this.edge.style.left = `${(fits - 1) * width}px`
    this.edge.hidden = !(this.navStyle === 'ios' && last > fits - 1)
    this.empty.hidden = !(fits > 1 && pages.length < fits)
    this.empty.style.left = `${pages.length * width}px`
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
    const width = top.offsetWidth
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
        uncover(under, top)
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
      } else this.layout()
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
      this.edge.addEventListener('pointerdown', (event) => this.dragFrom(event))
      this.append(this.edge, this.empty)
    }
    this.addEventListener('back', this.handleBack)
    this.resizer ??= new ResizeObserver(this.measure)
    this.resizer.observe(this)
    // A list beside the detail making its rows anew: the chosen one is marked again.
    this.rows ??= new MutationObserver(this.mark)
    this.rows.observe(this, { childList: true, subtree: true })
    drawNow(this)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    stacks.delete(this)
    this.removeEventListener('back', this.handleBack)
    this.resizer?.disconnect()
    this.rows?.disconnect()
  }

  private handleBack = (event: Event) => {
    event.stopPropagation()
    this.pop()
  }

  render(): void {
    super.render()
    const style = navStyle(this)
    if (this.navStyle !== style) this.navStyle = style
    this.measure()
    this.layout()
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
    // Columns: those before the last sit over it (a page moving in the last passes under
    // them), each with a hairline at its trailing edge.
    ':host > [leading]': {
      zIndex: '2',
      boxShadow: '0.5px 0 0 var(--tosi-separator, #0000002e)',
    },
    ':host > .tosi-nav-empty': {
      position: 'absolute',
      top: '0',
      right: '0',
      bottom: '0',
      display: 'grid',
      placeItems: 'center',
      padding:
        '24px max(24px, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px))) 24px 24px',
      textAlign: 'center',
      color: 'var(--tosi-text-muted, #666)',
      background:
        'var(--tosi-page-bg, var(--tosi-backdrop, var(--tosi-bg, #fff)))',
    },
    ':host > .tosi-nav-empty[hidden]': { display: 'none' },
    // A list in a column beside the detail: the row whose page is beside it is chosen, and
    // rows have no chevron (what they open shows beside them, not over them).
    ':host > [leading] .tosi-row[aria-current="true"]': {
      background:
        'var(--tosi-row-chosen, color-mix(in srgb, var(--tosi-accent, #007aff) 16%, transparent))',
    },
    ':host[nav-style="ios"] > [leading] .tosi-row[aria-current="true"]': {
      background: 'var(--tosi-accent, #007aff)',
      color: 'var(--tosi-accent-text, #fff)',
    },
    ':host[nav-style="ios"] > [leading] .tosi-row[aria-current="true"] .tosi-row-subtitle, :host[nav-style="ios"] > [leading] .tosi-row[aria-current="true"] .tosi-row-value':
      { color: 'inherit', opacity: '0.8' },
    ':host[nav-style="ios"] > [leading] .tosi-row[aria-current="true"]::after':
      {
        display: 'none',
      },
    ':host > [leading] tosi-list .tosi-row-chevron': { display: 'none' },
  }
}

export const tosiNavStack =
  TosiNavStack.elementCreator() as ElementCreator<TosiNavStack>
