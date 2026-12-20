# Scroll anchoring in iOS's WebKit (2026-12-20)

**Question:** does iOS's web view keep what is on screen in place when something above it changes
height (CSS Scroll Anchoring, `overflow-anchor`), as Chrome and Firefox do?

**VERIFIED: no.** In the iOS 26.5 Simulator, inside a debug shell: 100 px added above what was on
screen, the page scrolled 0 px, and `CSS.supports('overflow-anchor', 'auto')` is false. Playwright's
desktop WebKit (27.2) does anchor, as Chromium does, so a desktop run says nothing about iOS
(`native-probe.mjs`: a plain scroller and a shadow-root scroller with slotted content, both anchored
there). One app's settings page, opened at launch and scrolled, jumped as late lines arrived above
the reader's place.

**What was done:** `tosi-page` anchors itself where the browser doesn't (`ui/controls/anchor.ts`).

**The scenarios** (`scenarios.mjs`, `scenarios-2.mjs`) run `anchorScroll` with `always: true` in
Playwright WebKit, with the browser's own anchoring off (`overflow-anchor: none`). Build the module
for the page first: `bun build entry.ts --format=iife --outfile=anchor.js`, with entry.ts
`import * as A from '<repo>/ui/controls/anchor.ts'; (window as any).A = A`.
- A block above grows, the large title grows, a block above is removed: the page follows.
- A block below the screen grows, or one grows at the very top: nothing moves.
- A box that scrolls by itself, cut by the top and scrolled 300 inside, then a block below grows:
  0 (−300 before it was taken as a whole, as the 0.8.2 review found).
- A virtual list (`.virtual-list-padding` children) with a row on screen, its top spacer shrinking
  as tosijs spreads its estimate: 0 writes (−80 before it was taken as a whole).
- Paused (a smooth scroll to the top under way): nothing moves.

`differential.mjs` is the 0.8.2 review's harness: the same scenarios against Chromium's native
anchoring as the oracle. It is the starting point for a standing differential test (board
follow-up).
