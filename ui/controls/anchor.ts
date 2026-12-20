/*
  Scroll anchoring for a scroller whose browser has none. Chrome and Firefox keep what is on
  screen in place when something above it changes height (CSS Scroll Anchoring, `overflow-anchor`);
  iOS's WebKit does not (measured 2026-12-20 in the iOS 26.5 Simulator: 100 px added above what was
  on screen, the page did not move, and `CSS.supports('overflow-anchor', 'auto')` is false). So
  every line that arrives late above the reader's place jumped the page under their finger: one
  app's settings page, opened at launch and scrolled, jumped as its sync line, its storage figures
  and the show its player took up arrived.

  As the spec does it: the anchor is the first element on screen, found by walking down from the
  scroller's content (an element the top edge cuts through is entered, the first wholly below the
  edge is taken). Its place in the content (its top plus the scroll) is remembered, which scrolling
  does not change; when something in the content changes size, the scroller moves by however far
  the anchor's place moved. Every element on the way down is remembered too, so an anchor a redraw
  removed falls back to the deepest one still there. Nothing is anchored at the very top: there,
  what arrives above pushes the rest down, as it does everywhere.

  The walk never goes into an element that moves its own content: one that scrolls by itself
  (scrolling inside it moves nothing in the page, and its scrolling never reaches here, so an anchor
  inside it would make the next resize undo the reader's scroll of it), a tosijs virtual list (it
  moves its rows and spacers itself, deliberately "without writing scrollTop, which kills momentum
  on iOS"), or one marked `data-anchor="none"` (WebKit drops the `overflow-anchor` style, so an
  attribute is the way to say it there). Such an element is the anchor as a whole. What is fixed or
  sticky is never an anchor (the spec's exclusions): it does not move with the content. A smooth
  scroll the page asked for (back to the top) is never interrupted: anchoring waits until it is over.
*/

export interface Anchoring {
  /** Picks the anchor again: after the scroller has scrolled. */
  pick(): void
  /** Puts the anchor back where it was on screen: after the content's own children changed. */
  keep(): void
  /** Watches these elements' sizes (the content's own children, and anything above them). */
  watch(elements: Element[]): void
  /** No moves for this long (a smooth scroll the page asked for is under way). */
  pause(ms: number): void
  stop(): void
}

const nothing: Anchoring = {
  pick() {},
  keep() {},
  watch() {},
  pause() {},
  stop() {},
}

// An element the walk takes as a whole, never going into it (above).
const whole = (element: Element): boolean => {
  if (element.getAttribute('data-anchor') === 'none') return true
  if (element.querySelector(':scope > .virtual-list-padding') != null)
    return true
  const { overflowY } = getComputedStyle(element)
  return (
    (overflowY === 'auto' ||
      overflowY === 'scroll' ||
      overflowY === 'hidden') &&
    element.scrollHeight > element.clientHeight
  )
}
// What never moves with the content.
const pinned = (element: Element): boolean => {
  const { position } = getComputedStyle(element)
  return position === 'fixed' || position === 'sticky'
}

// Where the browser anchors by itself, it is left to: the two would both move the page.
export const browserAnchors = (): boolean =>
  typeof CSS !== 'undefined' &&
  CSS.supports?.('overflow-anchor', 'auto') === true

export function anchorScroll(
  scroller: HTMLElement,
  content: () => Element[],
  options: { always?: boolean } = {}
): Anchoring {
  if (typeof ResizeObserver === 'undefined') return nothing
  if (!options.always && browserAnchors()) return nothing
  // The way down to the anchor, outermost first, each with its place in the content.
  let chain: { element: Element; place: number }[] = []
  const edge = () => scroller.getBoundingClientRect().top
  const placeOf = (element: Element, top: number) =>
    element.getBoundingClientRect().top - top + scroller.scrollTop
  // An element with no box of its own (display: contents) stands for its children.
  const boxes = (elements: Element[]): Element[] =>
    elements.flatMap((element) => {
      const box = element.getBoundingClientRect()
      if (box.width === 0 && box.height === 0)
        return getComputedStyle(element).display === 'contents'
          ? boxes([...element.children])
          : []
      return [element]
    })

  const pick = () => {
    chain = []
    if (scroller.scrollTop <= 0) return
    const top = edge()
    let candidates = boxes(content())
    while (candidates.length > 0) {
      let cut: Element | null = null
      for (const element of candidates) {
        const box = element.getBoundingClientRect()
        if (box.bottom <= top || pinned(element)) continue
        if (box.top >= top) {
          chain.push({ element, place: placeOf(element, top) })
          return
        }
        cut = element
        break
      }
      if (cut == null) return
      chain.push({ element: cut, place: placeOf(cut, top) })
      if (whole(cut)) return
      candidates = boxes([...cut.children])
    }
  }

  let quietUntil = 0
  // Something changed size: put the anchor back where it was on screen.
  const keep = () => {
    if (Date.now() < quietUntil) return
    const held = [...chain].reverse().find((each) => each.element.isConnected)
    if (held != null && scroller.scrollTop > 0) {
      const moved = placeOf(held.element, edge()) - held.place
      if (Math.abs(moved) >= 1) {
        scroller.scrollTop += moved
        // For a check to count: how far the page moved itself.
        scroller.dispatchEvent(new CustomEvent('anchor', { detail: { moved } }))
      }
    }
    pick()
  }

  const sizes = new ResizeObserver(keep)
  const watched = new Set<Element>()
  return {
    pick,
    keep,
    pause(ms) {
      quietUntil = Date.now() + ms
      chain = []
    },
    watch(elements) {
      for (const element of watched)
        if (!elements.includes(element)) {
          sizes.unobserve(element)
          watched.delete(element)
        }
      for (const element of elements)
        if (!watched.has(element)) {
          sizes.observe(element)
          watched.add(element)
        }
    },
    stop() {
      sizes.disconnect()
      watched.clear()
      chain = []
    },
  }
}
