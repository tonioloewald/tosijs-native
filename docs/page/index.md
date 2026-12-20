# tosi-page

  `<tosi-page>`: one screen of an app, its top bar and its content, which scrolls under the bar.

  The bar follows the platform the look is drawn for (./nav-style.ts):

  - iOS: with `large`, the title is large at the top of the content and hands over to a
    small centred one in the bar as it scrolls under it. The back button names the page it
    goes back to. Once content is under the bar, the bar frosts. A large title with nothing
    in the bar above it (no back button, no buttons: `bare`) sits right under the status bar,
    with no empty bar above it, and the bar appears only once the title has scrolled away.
  - Material: a small bar, the title at its start after a back arrow; once content is under
    it, the bar takes the surface's tint.
  - plain: as Material, without the tint.

  On a phone held sideways (landscape and short), the little height there is goes to the
  content (the owner, 2026-12-08: a title "wasting sparse vertical space"). A page with nothing
  in its bar (`bare`: a tab's own page) at the screen's left edge has no bar at all: its title
  runs up the left side, reading bottom to top, in a strip taken from its own column. Every other
  page (one with a back button, or `beside` another in a nav stack's columns: a show's page beside
  the list of shows) has no large title, its title in a compact bar (32 points on iOS, as UIKit's
  in landscape; 48 elsewhere): the owner, 2026-12-10, a show's title up the side of its column
  "looks weird and wastes space".

  A tap on the bar, anywhere but its buttons, scrolls the page back to its top (as a tap on
  an iPhone's status bar does: the content scrolls in the page, which the system's tap cannot
  reach).

  Buttons go in slot="actions" (the bar's end) or slot="leading" (its start). A nav stack
  (./nav-stack.ts) sets `has-back` and `back` (the previous page's title) on the pages it
  pushes; the back button sends a `back` event, which the stack answers.

  Its sides keep clear of the safe area through --tosi-inset-left and --tosi-inset-right,
  which content in the page reads too (./list.ts, the look's .page-body).

  What is on screen stays in place when something above it changes height (a line that arrives
  late, a card that grows), as Chrome and Firefox keep it and iOS's WebKit does not: the page
  anchors itself there (./anchor.ts). Without it, every late line above the reader's place jumped
  the page under their finger.

  The content scrolls in the page, not the window, so pages can sit in a stack, each keeping
  its place. tosijs virtualizes a list only against itself or the window, so the page passes
  its scrolling on to the window: a list in a page virtualizes with
  `virtual: { height, scrollContainer: 'window' }` (./list.ts). tosijs #4685 asks for an
  element as the container, which would end the relay.
