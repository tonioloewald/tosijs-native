/*#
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
*/
import { ElementCreator, ElementsProxy, PartsMap, withAttributes } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { navStyle, drawNow } from './nav-style'
import { followLanguage, localize, textOf } from './localized'
import { anchorScroll, type Anchoring } from './anchor'

interface PageParts extends PartsMap {
  bar: HTMLElement
  back: HTMLButtonElement
  backLabel: HTMLSpanElement
  title: HTMLElement
  scroller: HTMLElement
  largeTitle: HTMLElement
  sideTitle: HTMLElement
}

export class TosiPage extends withAttributes({
  heading: '',
  // The heading (and the back button's name of the page before) is a reference string for
  // tosijs-ui's localize (./localized.ts).
  localized: false,
  large: false,
  hasBack: false,
  back: '',
  // Set by the page itself: content is under the bar; the large title has gone under it;
  // nothing is in the bar (no back button, no buttons).
  scrolled: false,
  collapsed: false,
  bare: false,
  // Reflected from the look, for the styles below: 'ios', 'material' or 'plain'.
  navStyle: '',
})<PageParts> {
  static preferredTagName = 'tosi-page'

  private frame = 0
  private anchoring: Anchoring | null = null

  // The scroller, for a stack or tab bar that scrolls a page back to its top.
  get scroller(): HTMLElement {
    return this.parts.scroller
  }

  private goBack = () => {
    this.dispatchEvent(new Event('back', { bubbles: true, composed: true }))
  }

  // Back to the top, smoothly: a tap on the bar, or the system's status-bar tap
  // (scrollPagesToTop, from native.on('scrollToTop')).
  scrollToTop() {
    // Anchoring writes scrollTop, which would stop the smooth scroll partway (./anchor.ts).
    this.anchoring?.pause(1500)
    this.parts.scroller.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // A tap on the bar (anywhere but one of its buttons) scrolls the page back to its top, as a
  // tap on the status bar does in an iPhone app.
  private toTop = (event: Event) => {
    const pressed = event
      .composedPath()
      .some(
        (node) =>
          node instanceof Element &&
          (node.closest?.('button, a, input, select') != null ||
            (node.hasAttribute('slot') && node !== this))
      )
    if (pressed) return
    this.scrollToTop()
  }

  private handleScroll = () => {
    // tosijs virtual lists in the page measure themselves against the window.
    window.dispatchEvent(new Event('scroll'))
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const { scroller, largeTitle } = this.parts
      const top = scroller.scrollTop
      const scrolled = top > 0
      const collapsed =
        largeTitle.offsetHeight === 0 || top > largeTitle.offsetHeight - 8
      if (this.scrolled !== scrolled) this.scrolled = scrolled
      if (this.collapsed !== collapsed) this.collapsed = collapsed
      this.anchoring?.pick()
    })
  }

  // What the page holds, above all the slotted content, for its anchoring: the large title, then
  // what is slotted.
  private contentSlot(): HTMLSlotElement | null {
    return this.parts.scroller.querySelector('slot:not([name])')
  }
  private held = (): Element[] => [
    this.parts.largeTitle,
    ...(this.contentSlot()?.assignedElements({ flatten: true }) ?? []),
  ]
  // A child added or taken away above what is on screen moves it as a resize does.
  private rewatch = () => {
    this.anchoring?.watch(this.held())
    this.anchoring?.keep()
  }

  content = ({ header, div, h1, button, span, slot }: ElementsProxy) => [
    // Not a banner: a list beside its page would make two of them, neither named, for a screen reader.
    header(
      { part: 'bar', role: 'presentation', onClick: this.toTop },
      div(
        { part: 'leading' },
        button(
          {
            part: 'back',
            type: 'button',
            'aria-label': localize('Back'),
            hidden: true,
            onClick: this.goBack,
          },
          span({ part: 'chevron' }, icons.chevronLeft()),
          span({ part: 'arrow' }, icons.arrowLeft()),
          span({ part: 'backLabel' })
        ),
        slot({ name: 'leading' })
      ),
      h1({ part: 'title' }),
      div({ part: 'actions' }, slot({ name: 'actions' }))
    ),
    div(
      { part: 'scroller', onScroll: this.handleScroll },
      h1({ part: 'largeTitle', 'aria-hidden': 'true' }),
      slot()
    ),
    // The title up the side, for a tab's own page on a phone held sideways; the page's one
    // heading there, the bar's being gone (shown only then: the styles below).
    h1({ part: 'sideTitle' }),
  ]

  private language = followLanguage(this)

  connectedCallback(): void {
    super.connectedCallback()
    this.language.start()
    drawNow(this)
    if (this.anchoring == null) {
      this.anchoring = anchorScroll(this.parts.scroller, this.held)
      this.contentSlot()?.addEventListener('slotchange', this.rewatch)
      this.rewatch()
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.language.stop()
    this.contentSlot()?.removeEventListener('slotchange', this.rewatch)
    this.anchoring?.stop()
    this.anchoring = null
  }

  render(): void {
    super.render()
    const style = navStyle(this)
    if (this.navStyle !== style) this.navStyle = style
    const { title, largeTitle, sideTitle, back, backLabel } = this.parts
    const heading = textOf(this.localized, this.heading)
    // Only what changed: the same text written again is a new node, drawn again.
    for (const each of [title, largeTitle, sideTitle])
      if (each.textContent !== heading) each.textContent = heading
    back.hidden = !this.hasBack
    const before = textOf(this.localized, this.back)
    if (backLabel.textContent !== before) backLabel.textContent = before
    back.setAttribute('aria-label', localize('Back'))
    const bare =
      !this.hasBack &&
      this.querySelector(
        ':scope > [slot="actions"], :scope > [slot="leading"]'
      ) == null
    if (this.bare !== bare) this.bare = bare
    if (!this.large || style !== 'ios') {
      if (!this.collapsed) this.collapsed = true
    } else if (this.parts.scroller.scrollTop === 0 && this.collapsed) {
      this.collapsed = false
    }
  }

  static shadowStyleSpec = {
    ':host': {
      position: 'absolute',
      inset: '0',
      display: 'block',
      overflow: 'hidden',
      color: 'var(--tosi-text, inherit)',
      // Opaque: a page slides over the one below, which must not show through it. The
      // look's backdrop (a gradient for Glass) is drawn on each page, so it moves with it.
      background:
        'var(--tosi-page-bg, var(--tosi-backdrop, var(--tosi-bg, #fff)))',
      _tosiPageBarHeight: '52px',
      /*
        The bar's buttons and title sit this much lower than its middle: half the gap the
        content leaves under the bar (the look's .page-body starts 8px down), so they are
        centred in the space seen between the top and the content, not in the bar alone (the
        owner, 2026-12-10: the round back button "too far up"). The bar reaches as much further
        down, over that gap; the content starts where it did.
      */
      _tosiPageBarDrop: '4px',
      // What the page and its content keep clear of at each side: the safe area, unless a
      // stack has put the page in a column away from that edge (./nav-stack.ts), which sets
      // these to 0 on the page.
      _tosiInsetLeft:
        'max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))',
      _tosiInsetRight:
        'max(env(safe-area-inset-right), var(--tosi-safe-right, 0px))',
    },
    ':host([nav-style="ios"])': { _tosiPageBarHeight: '44px' },
    ':host([nav-style="material"])': { _tosiPageBarHeight: '64px' },

    // The bar: over the content, which scrolls under it.
    '[part="bar"]': {
      position: 'absolute',
      top: '0',
      left: '0',
      right: '0',
      zIndex: '2',
      boxSizing: 'border-box',
      display: 'grid',
      /*
        The title centred while it fits, else cut short (an ellipsis) in the room the sides
        leave: the sides never narrower than what they hold, so a long title can't squash the
        back button (the owner, 2026-12-10: a show's long title pressed it into a sliver). The
        title's column grows to its text first; the sides share what is left.
      */
      gridTemplateColumns:
        'minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr)',
      alignItems: 'center',
      gap: '4px',
      height:
        'calc(var(--tosi-page-bar-height) + var(--tosi-page-bar-drop) + max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)))',
      padding:
        'calc(max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)) + var(--tosi-page-bar-drop)) max(8px, var(--tosi-inset-right)) 0 max(8px, var(--tosi-inset-left))',
      transition: 'background 0.2s, box-shadow 0.2s',
    },
    ':host(:not([nav-style="ios"])) [part="bar"]': {
      gridTemplateColumns: 'auto minmax(0, 1fr) auto',
      paddingLeft: 'max(4px, var(--tosi-inset-left))',
      paddingRight: 'max(4px, var(--tosi-inset-right))',
    },
    ':host([nav-style="ios"][scrolled]) [part="bar"]': {
      background: 'var(--tosi-page-bar-scrolled, #ffffffb3)',
      backdropFilter: 'blur(20px) saturate(1.6)',
      WebkitBackdropFilter: 'blur(20px) saturate(1.6)',
      boxShadow: '0 0.5px 0 var(--tosi-separator, #0000002e)',
    },
    ':host([nav-style="material"][scrolled]) [part="bar"]': {
      background: 'var(--tosi-page-bar-scrolled, #f3edf7)',
    },
    ':host([nav-style="plain"][scrolled]) [part="bar"]': {
      background: 'var(--tosi-page-bar-scrolled, #fff)',
      boxShadow: '0 1px 0 var(--tosi-separator, #0000001f)',
    },
    '[part="leading"], [part="actions"]': {
      display: 'flex',
      alignItems: 'center',
      minWidth: '0',
    },
    '[part="actions"]': { justifyContent: 'flex-end' },

    // A page with no heading has no empty one for a screen reader to stop at. Its room stays: the
    // bar's columns are laid out round it.
    'h1:empty': { visibility: 'hidden' },
    '[part="title"]': {
      margin: '0',
      minWidth: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
      fontSize: '17px',
      fontWeight: '600',
      textAlign: 'center',
      transition: 'opacity 0.15s',
    },
    ':host(:not([nav-style="ios"])) [part="title"]': {
      textAlign: 'start',
      fontSize: '22px',
      fontWeight: '400',
      paddingInlineStart: '12px',
    },
    ':host([nav-style="material"][has-back]) [part="title"], :host([nav-style="plain"][has-back]) [part="title"]':
      { paddingInlineStart: '4px' },
    ':host([nav-style="ios"][large]:not([collapsed])) [part="title"]': {
      opacity: '0',
    },
    // No transition until the page has been drawn in its look (./nav-style.ts, drawNow): the
    // bar's title faded out from the bare style at launch.
    ':host(:not([drawn])) [part="title"], :host(:not([drawn])) [part="bar"]': {
      transition: 'none',
    },

    /*
      Back: on iOS 26 a round glass button with a chevron and no label, the page's own title
      beside it, as Apple's apps now have it (the owner, 2026-12-10: the previous page's title
      beside this one's read "< This American Life  This American Life" on an episode's page,
      titled with its show). An arrow elsewhere.
    */
    '[part="back"]': {
      display: 'inline-flex',
      alignItems: 'center',
      minWidth: '0',
      minHeight: '44px',
      padding: '0',
      border: '0',
      background: 'none',
      font: 'inherit',
      color: 'inherit',
      cursor: 'pointer',
      WebkitTapHighlightColor: 'transparent',
    },
    '[part="back"][hidden]': { display: 'none' },
    '[part="chevron"], [part="arrow"]': { display: 'inline-flex' },
    ':host([nav-style="ios"]) [part="arrow"], :host(:not([nav-style="ios"])) [part="chevron"], [part="backLabel"]':
      { display: 'none' },
    ':host([nav-style="ios"]) [part="back"]': {
      position: 'relative',
      flexShrink: '0',
      justifyContent: 'center',
      width: '40px',
      height: '40px',
      minHeight: '40px',
      borderRadius: '50%',
      color: 'var(--tosi-text, inherit)',
      background: 'var(--tosi-tab-bar-bg, #ffffffb3)',
      backdropFilter: 'blur(24px) saturate(1.8)',
      WebkitBackdropFilter: 'blur(24px) saturate(1.8)',
      boxShadow: 'inset 0 0 0 0.5px #ffffff80, 0 2px 8px #0000001f',
      _tosiIconSize: '22px',
      _tosiIconStroke: 'currentColor',
    },
    ':host([nav-style="ios"]) [part="back"]:active': { opacity: '0.4' },
    /*
      The chevron centred by eye, not by its box: the triangle from its point to its open ends
      (what the eye weighs) is centred a 24th of the icon toward the open side, so it is moved
      that much toward its point (the owner, 2026-12-10: "not quite visually centered").
      tosijs-ui #5147 asks for this in the icons themselves.
    */
    ':host([nav-style="ios"]) [part="chevron"]': {
      translate: 'calc(var(--tosi-icon-size, 24px) / -24) 0',
    },
    // A finger's room beyond the circle (48 points at least), so it is easy to tap.
    ':host([nav-style="ios"]) [part="back"]::before': {
      content: '""',
      position: 'absolute',
      inset: '-4px',
    },
    '[part="backLabel"]': {
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    },
    ':host(:not([nav-style="ios"])) [part="back"]': {
      justifyContent: 'center',
      width: '48px',
      height: '48px',
      borderRadius: '50%',
      _tosiIconSize: '24px',
      _tosiIconStroke: 'currentColor',
    },
    ':host(:not([nav-style="ios"])) [part="back"]:active': {
      background: 'color-mix(in srgb, currentColor 12%, transparent)',
    },

    // The content: the whole page, padded below the bar (and above a tab bar or the home
    // indicator), so it scrolls under both.
    '[part="scroller"]': {
      position: 'absolute',
      inset: '0',
      boxSizing: 'border-box',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      WebkitOverflowScrolling: 'touch',
      paddingTop:
        'calc(var(--tosi-page-bar-height) + max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)))',
      paddingBottom:
        'var(--tosi-page-bottom-inset, max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)))',
    },
    '[part="largeTitle"]': {
      display: 'none',
      margin: '0',
      padding: '2px max(16px, var(--tosi-inset-left)) 8px',
      // Larger text grows it, to one and a half (iOS caps its large titles too); the bar's
      // title, like UIKit's, stays its size: there is no room.
      fontSize: 'calc(34px * min(var(--tosi-text-scale, 1), 1.5))',
      lineHeight: 'calc(41px * min(var(--tosi-text-scale, 1), 1.5))',
      fontWeight: '700',
      letterSpacing: '0.4px',
    },
    ':host([nav-style="ios"][large]) [part="largeTitle"]': { display: 'block' },
    // Nothing in the bar: the large title starts under the status bar, and the bar is clear
    // (and lets touches through) until the title has scrolled away under it.
    ':host([nav-style="ios"][large][bare]) [part="scroller"]': {
      paddingTop:
        'calc(max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)) + 4px)',
    },
    ':host([nav-style="ios"][large][bare]:not([collapsed])) [part="bar"]': {
      background: 'transparent',
      backdropFilter: 'none',
      WebkitBackdropFilter: 'none',
      boxShadow: 'none',
      pointerEvents: 'none',
    },
    '[part="sideTitle"]': { display: 'none' },
    /*
      A phone held sideways. Every page keeping a bar: no large title, and a compact bar with the
      title in it from the start (UIKit's in landscape is 32 points). A tab's own page (bare) at
      the screen's left edge (not `beside` another, which a nav stack marks): no bar, its title
      up a strip at the left of its own column, in the safe area's width or more (the notch
      side), written top to bottom and turned half round, so it reads bottom to top.
      As specific as the large-title rules above, and after them.
    */
    '@media (orientation: landscape) and (max-height: 500px)': {
      ':host([nav-style="ios"])': { _tosiPageBarHeight: '32px' },
      ':host([nav-style="ios"]) [part="back"]': {
        width: '32px',
        height: '32px',
        minHeight: '32px',
      },
      ':host([nav-style="ios"]) [part="back"]::before': { inset: '-8px' },
      ':host([nav-style="material"]), :host([nav-style="plain"])': {
        _tosiPageBarHeight: '48px',
      },
      ':host([nav-style][large]) [part="largeTitle"]': { display: 'none' },
      ':host([nav-style][large]:not([collapsed])) [part="title"]': {
        opacity: '1',
      },
      ':host([nav-style][large][bare]) [part="scroller"]': {
        paddingTop:
          'calc(var(--tosi-page-bar-height) + max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)))',
      },
      ':host([nav-style][large][bare]:not([collapsed])) [part="bar"]': {
        pointerEvents: 'auto',
      },

      ':host([bare]:not([beside]))': {
        _tosiSideTitle:
          'calc(max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)) + 48px)',
      },
      ':host([bare]:not([beside])) [part="bar"], :host([bare]:not([beside])) [part="largeTitle"], :host([bare][nav-style][large]:not([beside])) [part="bar"], :host([bare][nav-style][large]:not([beside])) [part="largeTitle"]':
        { display: 'none' },
      ':host([bare]:not([beside])) [part="scroller"], :host([bare][nav-style][large]:not([beside])) [part="scroller"]':
        {
          left: 'var(--tosi-side-title)',
          paddingTop:
            'calc(max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)) + 8px)',
          _tosiInsetLeft: '0px',
        },
      ':host([bare]:not([beside])) [part="sideTitle"]': {
        display: 'block',
        position: 'absolute',
        // Below the status bar, which stays at the top on a phone on its side.
        top: 'max(env(safe-area-inset-top), var(--tosi-safe-top, 0px))',
        bottom: '0',
        left: '0',
        width: 'var(--tosi-side-title)',
        boxSizing: 'border-box',
        margin: '0',
        // The safe area's side is the right before the half turn, the left after it.
        padding:
          '12px max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)) 12px 0',
        // Written top to bottom and turned half round: it reads bottom to top, centred on the
        // strip (the owner: centred).
        writingMode: 'vertical-rl',
        transform: 'rotate(180deg)',
        textAlign: 'center',
        fontSize: '28px',
        lineHeight: '48px',
        fontWeight: '700',
        letterSpacing: '0.4px',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
      },
    },
  }
}

export const tosiPage = TosiPage.elementCreator() as ElementCreator<TosiPage>

/**
 * Scrolls the page in front back to its top: what an app passes `native.on('scrollToTop')`
 * (a tap on an iPhone's status bar), which the web view cannot deliver to a page that scrolls
 * itself. Every page showing, since only the one in front of each stack and tab is.
 */
export function scrollPagesToTop(root: ParentNode = document) {
  for (const page of root.querySelectorAll<TosiPage>('tosi-page')) {
    if (page.checkVisibility()) page.scrollToTop()
  }
}
