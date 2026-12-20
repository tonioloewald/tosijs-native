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
*/

export interface Anchoring {
  /** Picks the anchor again: after the scroller has scrolled. */
  pick(): void
  /** Watches these elements' sizes (the content's own children, and anything above them). */
  watch(elements: Element[]): void
  stop(): void
}

const nothing: Anchoring = { pick() {}, watch() {}, stop() {} }

// Where the browser anchors by itself, it is left to: the two would both move the page.
export const browserAnchors = (): boolean =>
  typeof CSS !== 'undefined' && CSS.supports?.('overflow-anchor', 'auto') === true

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
        if (box.bottom <= top) continue
        if (box.top >= top) {
          chain.push({ element, place: placeOf(element, top) })
          return
        }
        cut = element
        break
      }
      if (cut == null) return
      chain.push({ element: cut, place: placeOf(cut, top) })
      candidates = boxes([...cut.children])
    }
  }

  // Something changed size: put the anchor back where it was on screen.
  const keep = () => {
    const held = [...chain].reverse().find((each) => each.element.isConnected)
    if (held != null && scroller.scrollTop > 0) {
      const moved = placeOf(held.element, edge()) - held.place
      if (Math.abs(moved) >= 1) scroller.scrollTop += moved
    }
    pick()
  }

  const sizes = new ResizeObserver(keep)
  const watched = new Set<Element>()
  return {
    pick,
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
