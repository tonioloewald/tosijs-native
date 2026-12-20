// Playwright from wherever it is installed: PLAYWRIGHT=/path/to/playwright/index.mjs
const { webkit, chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright')
const bundle = process.argv[2]
const which = process.argv[3] || 'webkit'
const mode = process.argv[4] || 'native'
const browser = await (which === 'chromium' ? chromium : webkit).launch()
const page = await browser.newPage({ viewport: { width: 500, height: 800 } })
page.on('console', (m) => console.log('console:', m.text()))
page.on('pageerror', (e) => console.log('pageerror:', e.message))
await page.setContent('<!doctype html><html><body style="margin:0"></body></html>')
await page.addScriptTag({ path: bundle })
const result = await page.evaluate(async (mode) => {
  const out = { supports: CSS.supports('overflow-anchor', 'auto'), mode }
  if (mode === 'js') { const orig = CSS.supports.bind(CSS); CSS.supports = (a, b) => (a === 'overflow-anchor' ? false : orig(a, b)) }
  const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)) }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const make = (children) => {
    const holder = document.createElement('div')
    Object.assign(holder.style, { position: 'fixed', left: '0', top: '0', width: '400px', height: '600px' })
    const page = window.tosiPage({ heading: 'H' }, ...children)
    holder.append(page)
    document.body.append(holder)
    if (mode === 'js' || mode === 'none') page.scroller.style.overflowAnchor = 'none'
    if (mode === 'none') { const o = CSS.supports; }
    return { holder, page }
  }
  const block = (h, text = '') => { const b = document.createElement('div'); b.style.height = h + 'px'; b.textContent = text; return b }

  // 1. baseline: a block inside the one slotted child grows above
  {
    const body = document.createElement('div')
    const blocks = Array.from({ length: 40 }, (_, i) => block(60, 'b' + i))
    body.append(...blocks)
    const { holder, page } = make([body])
    await frames(2); page.scroller.scrollTop = 900; await frames(2)
    const at = page.scroller.scrollTop
    blocks[2].style.height = '160px'; await frames(3)
    out.baselineGrow = page.scroller.scrollTop - at
    holder.remove()
  }
  // 2. several slotted children; one ABOVE the reader is removed (a direct child)
  {
    const kids = Array.from({ length: 40 }, (_, i) => block(60, 'k' + i))
    const { holder, page } = make(kids)
    await frames(2); page.scroller.scrollTop = 900; await frames(2)
    const at = page.scroller.scrollTop
    kids[3].remove(); await frames(4); await wait(50); await frames(2)
    out.directChildRemoved = { moved: page.scroller.scrollTop - at, want: -60 }
    // and a direct child added above
    const at2 = page.scroller.scrollTop
    page.insertBefore(block(80, 'new'), kids[1]); await frames(4); await wait(50); await frames(2)
    out.directChildAdded = { moved: page.scroller.scrollTop - at2, want: 80 }
    holder.remove()
  }
  // 3. a nested vertical scroller inside the content, which becomes the anchor's way down
  {
    const body = document.createElement('div')
    const top = Array.from({ length: 10 }, (_, i) => block(60, 't' + i))
    const inner = document.createElement('div')
    Object.assign(inner.style, { height: '500px', overflowY: 'auto' })
    inner.append(...Array.from({ length: 40 }, (_, i) => block(50, 'in' + i)))
    const rest = Array.from({ length: 20 }, (_, i) => block(60, 'r' + i))
    body.append(...top, inner, ...rest)
    const { holder, page } = make([body])
    await frames(2)
    // inner starts at 600 + paddingTop; scroll so its top is above the edge (the edge cuts it)
    page.scroller.scrollTop = 700; await frames(3)
    const at = page.scroller.scrollTop
    inner.scrollTop = 300; await frames(3)   // the reader scrolls the inner list
    out.innerScrollNoPageMove = page.scroller.scrollTop - at
    // then something BELOW the screen changes size (should not move the page at all)
    rest[15].style.height = '100px'; await frames(4)
    out.nestedScroller = { moved: page.scroller.scrollTop - at, want: 0 }
    holder.remove()
  }
  // 4. smooth scroll to top, something above the reader grows mid-way
  {
    const body = document.createElement('div')
    const blocks = Array.from({ length: 200 }, (_, i) => block(60, 'b' + i))
    body.append(...blocks)
    const { holder, page } = make([body])
    await frames(2); page.scroller.scrollTop = 6000; await frames(2)
    page.scrollToTop()
    await wait(120)
    const mid = page.scroller.scrollTop
    // something above the current place grows (a late line / an image loading)
    const idx = Math.max(0, Math.floor(mid / 60) - 10)
    blocks[idx].style.height = '200px'
    await wait(1500)
    out.smoothToTop = { midway: mid, grewBlock: idx, endedAt: page.scroller.scrollTop, want: 0 }
    holder.remove()
  }
  // 5. a sticky section header inside the content
  {
    const body = document.createElement('div')
    const pre = Array.from({ length: 5 }, (_, i) => block(60, 'p' + i))
    const section = document.createElement('section')
    const head = block(40, 'sticky head'); Object.assign(head.style, { position: 'sticky', top: '0', background: '#eee' })
    section.append(head, ...Array.from({ length: 30 }, (_, i) => block(60, 's' + i)))
    body.append(...pre, section)
    const { holder, page } = make([body])
    await frames(2); page.scroller.scrollTop = 900; await frames(3)
    const at = page.scroller.scrollTop
    pre[1].style.height = '160px'; await frames(4)
    out.stickyAnchor = { moved: page.scroller.scrollTop - at, want: 100 }
    holder.remove()
  }

  // 2b. a direct child above removed, then something BELOW the screen grows
  {
    const kids = Array.from({ length: 40 }, (_, i) => block(60, 'k' + i))
    const { holder, page } = make(kids)
    await frames(2); page.scroller.scrollTop = 900; await frames(2)
    const at = page.scroller.scrollTop
    kids[3].remove(); await frames(4); await wait(50); await frames(2)
    const afterRemove = page.scroller.scrollTop - at
    kids[38].style.height = '100px'; await frames(4)
    out.removeThenGrowBelow = { afterRemove, afterGrowBelow: page.scroller.scrollTop - at - afterRemove, wantAfterGrowBelow: 0 }
    holder.remove()
  }
  // 4b. smooth scroll to top from far down, a block above the reader grows at several moments
  {
    const body = document.createElement('div')
    const blocks = Array.from({ length: 600 }, (_, i) => block(60, 'b' + i))
    body.append(...blocks)
    const { holder, page } = make([body])
    await frames(2); page.scroller.scrollTop = 30000; await frames(2)
    page.scrollToTop()
    const trace = []
    let grown = 0
    for (let f = 0; f < 240; f++) {
      await frames(1)
      const t = page.scroller.scrollTop
      trace.push(Math.round(t))
      if (grown < 3 && t < 28000 && t > 2000 && f % 5 === 0) {
        const idx = Math.floor(t / 60) - 5
        blocks[idx].style.height = '120px'
        grown++
      }
    }
    await wait(500)
    out.smoothToTopFar = { endedAt: page.scroller.scrollTop, want: 0, trace: trace.filter((_, i) => i % 6 === 0).slice(0, 14) }
    holder.remove()
  }

  // 6. a position: fixed button slotted first (a floating action button), content after it
  {
    const fab = block(48, 'fab'); Object.assign(fab.style, { position: 'fixed', bottom: '16px', right: '16px', width: '48px' })
    const body = document.createElement('div')
    const blocks = Array.from({ length: 40 }, (_, i) => block(60, 'b' + i))
    body.append(...blocks)
    const { holder, page } = make([fab, body])
    await frames(2); page.scroller.scrollTop = 900; await frames(3)
    const at = page.scroller.scrollTop
    blocks[2].style.height = '160px'; await frames(4)
    out.fixedFirst = { moved: page.scroller.scrollTop - at, want: 100 }
    holder.remove()
  }
  return out
}, mode)
console.log(which, mode, JSON.stringify(result))
await browser.close()
