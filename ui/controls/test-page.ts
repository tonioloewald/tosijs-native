/*
  A page's globals on globalThis (happy-dom), with no layout and every animation over at once: for a
  test of the controls in a process of its own (nav-stack.model.ts, settings.model.ts), since the
  other tests must not see them. Imported first, before anything that defines an element.
*/
import { Window } from 'happy-dom'

/** Bun's own Event, for what is told to Bun's own global. */
export const NativeEvent = globalThis.Event

const page = new Window({ url: 'https://app.test/', width: 390, height: 844 })
const g = globalThis as any
for (const key of Object.getOwnPropertyNames(page)) {
  if (key in g) continue
  try {
    g[key] = (page as any)[key]
  } catch {}
}
for (const key of [
  'window',
  'document',
  'navigator',
  'location',
  'HTMLElement',
  'customElements',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'matchMedia',
  'Event',
  'CustomEvent',
  'Node',
  'Element',
  'MutationObserver',
])
  if ((page as any)[key] != null) g[key] = (page as any)[key]
g.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
// Shown means in the page and not inert (no layout here); every animation ends at once.
g.HTMLElement.prototype.getClientRects = function (this: Element) {
  return this.isConnected ? [{}] : []
}
g.HTMLElement.prototype.animate = function () {
  return {
    finished: Promise.resolve(),
    cancel() {},
    finish() {},
    onfinish: null,
  }
}
