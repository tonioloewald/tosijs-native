/*
  A model test of the nav stack's history (run by nav-stack.test.ts in a process of its own, since
  it puts a page's globals and a simulated `history` on globalThis). Seeded random sequences of
  pushes and pops on the shown stack and a hidden one, covers opened and closed (the top one or
  one under it), the listener's Back and Forward, tab switches drawn at once or later, and a pop
  followed at once by a tab switch (#5336), against a History that lands each traversal later,
  as a browser does. After every step settles: history's position (entries above the app's
  first) is the shown stack's depth plus the covers open, and its entry is the one that state
  should have. Before the module loads, history sits on an entry two pages deep, as after a
  reload there (#5321): it must go back to the app's first entry.

    bun ui/controls/nav-stack.model.ts [runs] [steps] [seed]
*/
import { Window } from 'happy-dom'

const runs = Number(process.argv[2] ?? 300)
const steps = Number(process.argv[3] ?? 40)
const firstSeed = Number(process.argv[4] ?? 1)

// popstate goes to Bun's own global, as the module listens there: with Bun's own Event.
const NativeEvent = globalThis.Event

// ---- a page, without layout or animation ----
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

// ---- a History that lands each traversal in a later task, as a browser does ----
type Entry = { state: any }
class FakeHistory {
  // entries[0] is the page before the app; the app's first entry is 1.
  entries: Entry[] = [{ state: 'before the app' }, { state: null }]
  index = 1
  inFlight = 0
  get state() {
    return this.entries[this.index].state
  }
  get length() {
    return this.entries.length
  }
  pushState(state: any) {
    this.entries = this.entries.slice(0, this.index + 1)
    this.entries.push({ state: structuredClone(state) })
    this.index++
  }
  replaceState(state: any) {
    this.entries[this.index] = { state: structuredClone(state) }
  }
  go(delta: number) {
    if (!delta) throw new Error('history.go(0) reloads the page')
    const to = this.index + delta
    if (to < 0 || to >= this.entries.length) return
    this.inFlight++
    setTimeout(() => {
      this.inFlight--
      this.index = to
      const event = new NativeEvent('popstate')
      Object.defineProperty(event, 'state', {
        value: structuredClone(this.state),
      })
      globalThis.dispatchEvent(event)
    }, 0)
  }
  back() {
    this.go(-1)
  }
  forward() {
    this.go(1)
  }
}
const fake = new FakeHistory()
// Loaded two pages deep, as after a reload there (#5321).
fake.entries.push({ state: { tosiNav: 1 } }, { state: { tosiNav: 2 } })
fake.index = 3
g.history = fake

const settle = async () => {
  for (let quiet = 0, i = 0; quiet < 4 && i < 400; i++) {
    await new Promise((done) => setTimeout(done, 0))
    quiet = fake.inFlight === 0 ? quiet + 1 : 0
  }
}

const { tosiNavStack, tosiPage, tosiTabBar, openCover, closeCover } =
  await import('./index')

await settle()
if (fake.index !== 1)
  throw new Error(
    `loaded two pages deep: history should be back at the app's first entry, it is at ${
      fake.index - 1
    }`
  )

// A seeded generator (mulberry32), so a failure can be run again.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

let failed = 0
for (let run = 0; run < runs && failed === 0; run++) {
  const seed = firstSeed + run
  const next = random(seed)
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)]
  // A fresh app at its first entry, nothing ahead of it.
  document.body.replaceChildren()
  fake.entries = fake.entries.slice(0, fake.index + 1)
  if (fake.index !== 1) throw new Error(`run ${seed} began at ${fake.index}`)
  const a = tosiNavStack(
    { name: 'a', label: 'A', icon: 'list' },
    tosiPage({ heading: 'A' })
  ) as any
  const b = tosiNavStack(
    { name: 'b', label: 'B', icon: 'plus' },
    tosiPage({ heading: 'B' })
  ) as any
  const tabs = tosiTabBar(a, b) as any
  document.body.append(tabs)
  await settle()
  const covers: HTMLElement[] = []
  const shown = () => (tabs.value === 'b' ? b : a)
  const hidden = () => (tabs.value === 'b' ? a : b)
  const done: string[] = []
  let left = false

  const ops: Record<string, () => void | Promise<void>> = {
    push: () => shown().push(tosiPage({ heading: 'p' })),
    'push on the hidden stack': () => hidden().push(tosiPage({ heading: 'h' })),
    pop: () => shown().pop(),
    'pop to root': () => shown().popToRoot(),
    'pop the hidden stack to its root': () => hidden().popToRoot(),
    'open a cover': () => {
      const cover = document.createElement('div')
      covers.push(cover)
      openCover(cover, {
        onClose: () => covers.splice(covers.indexOf(cover), 1),
      })
    },
    'close the top cover': () => closeCover(),
    'close a cover under another': () => {
      if (covers.length > 1) closeCover(covers[0])
    },
    Back: () => {
      if (fake.index === 1) left = true
      fake.back()
    },
    Forward: () => fake.forward(),
    'show the other tab': () => {
      tabs.value = tabs.value === 'b' ? 'a' : 'b'
    },
    'show the other tab, drawn at once': () => {
      tabs.value = tabs.value === 'b' ? 'a' : 'b'
      tabs.render()
    },
    'pop, then show the other tab at once (#5336)': () => {
      shown().pop()
      tabs.value = tabs.value === 'b' ? 'a' : 'b'
      tabs.render()
    },
  }
  const names = Object.keys(ops)
  for (let step = 0; step < steps; step++) {
    let name = pick(names)
    // Leaving the app ends a run; Back at the app's first entry is kept rare.
    if (name === 'Back' && fake.index === 1 && next() < 0.9) name = 'push'
    done.push(name)
    await ops[name]()
    await settle()
    if (left || fake.index === 0) break
    const depth = shown().standing.length - 1
    const position = fake.index - 1
    const state = fake.state as { tosiNav?: number; tosiCover?: number } | null
    const problems: string[] = []
    if (position !== depth + covers.length)
      problems.push(
        `history is ${position} deep; the shown stack is ${depth} deep with ${covers.length} cover(s) open`
      )
    if (covers.length === 0 && (state?.tosiNav ?? 0) !== depth)
      problems.push(
        `its entry says ${JSON.stringify(state)} for a stack ${depth} deep`
      )
    if (covers.length > 0 && !state?.tosiCover)
      problems.push(
        `a cover is open, but its entry is ${JSON.stringify(state)}`
      )
    if (problems.length) {
      failed++
      console.log(
        `run ${seed}, step ${step + 1}: ${problems.join(
          '; '
        )}\n  after: ${done.join(' → ')}`
      )
      break
    }
  }
  // Back to the app's first entry for the next run, every cover closed.
  while (covers.length) covers.pop()
  if (fake.index === 0) fake.index = 1
  while (fake.index > 1) {
    fake.back()
    await settle()
  }
  document.body.replaceChildren()
  await settle()
}
console.log(
  failed
    ? 'the nav stack and history disagree'
    : `${runs} runs of ${steps} steps: history and the stacks agree`
)
process.exit(failed ? 1 : 0)
