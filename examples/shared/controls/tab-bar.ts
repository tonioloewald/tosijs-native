/*
  <tosi-tab-bar>: the bottom bar of a tabbed app (iOS's tab bar, Material's navigation bar)
  over the tabs themselves.

  Each child is a tab: give it `name`, `label` and `icon` (a tosijs-ui icon name). Usually it
  is a nav stack (./nav-stack.ts), so each tab keeps its own pages, as on both platforms.
  `value` is the shown tab's name; changing it sends `change`. Tapping the shown tab again
  goes back to its first page, and on the first page scrolls it to the top.

  A child with the `action` attribute is not a tab but a button in the bar (its `label` and
  `icon` too): tapping it sends `action` to that child, and nothing is shown or chosen. For an
  app-wide action that belongs beside the tabs (getting episodes ready before going offline,
  say); it is never a page. The child's `disabled` attribute disables its button (dimmed), and
  follows changes.

  The bar is the look's (./nav-style.ts): on iOS a floating capsule of frosted glass, the
  shown tab in the accent; on Material a full-width bar whose shown tab has a pill behind
  its icon. The tabs' pages scroll under it: the bar sets --tosi-page-bottom-inset for them.
  Each button is at most 120px wide (they share a narrower bar evenly), so on a wide screen
  (an iPad, a phone on its side) the buttons stay together in the middle: the iOS capsule
  is only as wide as its buttons, and Material's bar keeps its full width with them centred.
*/
import {
  ElementCreator,
  elements,
  ElementsProxy,
  PartsMap,
  withAttributes,
} from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { navStyle, drawNow } from './nav-style'
import { syncHistory, TosiNavStack } from './nav-stack'
import { labelOf } from './localized'

interface TabBarParts extends PartsMap {
  bar: HTMLElement
}

export class TosiTabBar extends withAttributes({
  // Reflected from the look, for the styles below.
  navStyle: '',
  // Each tab's label is a reference string for tosijs-ui's localize (./localized.ts).
  localized: false,
})<TabBarParts> {
  static preferredTagName = 'tosi-tab-bar'

  value = ''
  private built = ''
  private synced = ''

  get tabs(): HTMLElement[] {
    return [...this.children] as HTMLElement[]
  }

  private choose = (name: string) => {
    if (name !== this.value) {
      this.value = name
      return
    }
    const tab = this.tabs.find((tab) => tab.getAttribute('name') === name)
    if (tab instanceof TosiNavStack && tab.pages.length > 1) tab.popToRoot()
    else {
      const page = tab instanceof TosiNavStack ? tab.top : tab
      const scroller = (page as { scroller?: HTMLElement })?.scroller
      scroller?.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  content = ({ div, nav, slot }: ElementsProxy) => [
    div({ part: 'tabs' }, slot()),
    nav({ part: 'bar', role: 'tablist' }),
  ]

  // An action's `disabled`, followed as it changes.
  private watched?: MutationObserver
  connectedCallback(): void {
    super.connectedCallback()
    this.watched ??= new MutationObserver(() => this.queueRender())
    this.watched.observe(this, {
      subtree: false,
      childList: true,
      attributes: false,
    })
    for (const tab of this.tabs)
      if (tab.hasAttribute('action'))
        this.watched.observe(tab, {
          attributes: true,
          attributeFilter: ['disabled'],
        })
    drawNow(this)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.watched?.disconnect()
  }

  render(): void {
    super.render()
    const style = navStyle(this)
    if (this.navStyle !== style) this.navStyle = style
    const tabs = this.tabs
    if (!this.value && tabs.length)
      this.value = tabs[0].getAttribute('name') ?? ''
    // The bar's buttons, made again only when the tabs change.
    const signature =
      String(this.localized) +
      tabs
        .map((tab) =>
          ['name', 'label', 'icon', 'action'].map((key) =>
            tab.getAttribute(key)
          )
        )
        .join('|')
    if (signature !== this.built) {
      this.built = signature
      const { button, span } = elements
      this.parts.bar.replaceChildren(
        ...tabs.map((tab) => {
          const name = tab.getAttribute('name') ?? ''
          const icon = tab.getAttribute('icon') ?? 'circle'
          const draw = (icons as Record<string, () => Element>)[icon]
          const action = tab.hasAttribute('action')
          return button(
            {
              part: 'tab',
              type: 'button',
              // An action is drawn as a tab is, but is a plain button to assistive tech.
              ...(action ? { 'data-action': '' } : { role: 'tab' }),
              'data-name': name,
              onClick: () =>
                action
                  ? tab.dispatchEvent(new Event('action'))
                  : this.choose(name),
            },
            span({ part: 'indicator' }, draw ? draw() : ''),
            span(
              { part: 'label' },
              labelOf(this.localized, tab.getAttribute('label') ?? name)
            )
          )
        })
      )
    }
    for (const tab of tabs) {
      const chosen = tab.getAttribute('name') === this.value
      tab.toggleAttribute('covered', !chosen)
      tab.inert = !chosen
    }
    for (const button of this.parts.bar
      .children as HTMLCollectionOf<HTMLButtonElement>) {
      if (button.getAttribute('role') === 'tab')
        button.setAttribute(
          'aria-selected',
          String(button.dataset.name === this.value)
        )
      else
        button.disabled =
          tabs
            .find((tab) => tab.getAttribute('name') === button.dataset.name)
            ?.hasAttribute('disabled') ?? false
    }
    // History follows the shown tab's stack (only when the tab changes: a stack in the
    // middle of a pop still counts the page that is leaving).
    if (this.synced !== this.value) {
      this.synced = this.value
      syncHistory()
    }
  }

  static shadowStyleSpec = {
    ':host': {
      position: 'absolute',
      inset: '0',
      display: 'block',
      overflow: 'hidden',
      _tosiPageBottomInset:
        'calc(56px + max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)))',
    },
    ':host([nav-style="ios"])': {
      _tosiPageBottomInset:
        'calc(80px + max(0px, max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)) - 12px))',
    },
    ':host([nav-style="material"])': {
      _tosiPageBottomInset:
        'calc(80px + max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)))',
    },
    '[part="tabs"]': { position: 'absolute', inset: '0' },
    '::slotted([covered])': { visibility: 'hidden' },

    '[part="bar"]': {
      position: 'absolute',
      zIndex: '4',
      left: '0',
      right: '0',
      bottom: '0',
      boxSizing: 'border-box',
      display: 'flex',
      justifyContent: 'center',
      height:
        'calc(56px + max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)))',
      paddingBottom:
        'max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px))',
      background: 'var(--tosi-tab-bar-bg, #fff)',
      boxShadow: '0 -1px 0 var(--tosi-separator, #0000001f)',
    },
    // iOS 26: a floating capsule of glass above the home indicator, as wide as its buttons
    // (left and right are the least room either side; the auto margins centre it). Its
    // buttons' widths are its least width too, so max-width keeps it inside the gutters
    // on a phone, where they shrink to share it.
    ':host([nav-style="ios"]) [part="bar"]': {
      _tosiTabBarLeft:
        'max(20px, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))',
      _tosiTabBarRight:
        'max(20px, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))',
      left: 'var(--tosi-tab-bar-left)',
      right: 'var(--tosi-tab-bar-right)',
      width: 'fit-content',
      maxWidth:
        'calc(100% - var(--tosi-tab-bar-left) - var(--tosi-tab-bar-right))',
      marginInline: 'auto',
      bottom:
        'max(10px, calc(max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)) - 12px))',
      height: '62px',
      padding: '4px',
      borderRadius: '999px',
      backdropFilter: 'blur(24px) saturate(1.8)',
      WebkitBackdropFilter: 'blur(24px) saturate(1.8)',
      boxShadow:
        'inset 0 0 0 0.5px #ffffff80, 0 8px 24px #0000001f, 0 1px 3px #00000014',
    },
    ':host([nav-style="material"]) [part="bar"]': {
      height:
        'calc(80px + max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px)))',
      boxShadow: 'none',
    },

    // A definite width (not flex-basis) so the capsule's fit-content counts 120px a button.
    '[part="tab"]': {
      flex: '0 1 auto',
      width: '120px',
      minWidth: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '2px',
      padding: '0',
      border: '0',
      background: 'none',
      font: 'inherit',
      color: 'var(--tosi-text-muted, #666)',
      cursor: 'pointer',
      WebkitTapHighlightColor: 'transparent',
      _tosiIconSize: '24px',
      _tosiIconStroke: 'currentColor',
    },
    '[part="tab"]:disabled': { opacity: '0.4', cursor: 'default' },
    '[part="tab"][aria-selected="true"]': {
      color: 'var(--tosi-accent, #007aff)',
    },
    '[part="indicator"]': {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
    },
    '[part="label"]': {
      maxWidth: '100%',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
      fontSize: '11px',
      fontWeight: '500',
    },

    ':host([nav-style="ios"]) [part="tab"]': {
      borderRadius: '999px',
      _tosiIconSize: '25px',
    },
    ':host([nav-style="ios"]) [part="tab"][aria-selected="true"]': {
      background: 'var(--tosi-tab-bar-indicator, #0000000f)',
    },
    ':host([nav-style="ios"]) [part="label"]': {
      fontSize: '10px',
      fontWeight: '600',
    },

    ':host([nav-style="material"]) [part="tab"]': {
      gap: '4px',
      paddingTop: '4px',
      color: 'var(--tosi-text-muted, #49454f)',
    },
    ':host([nav-style="material"]) [part="indicator"]': {
      width: '64px',
      height: '32px',
      borderRadius: '16px',
      transition: 'background 0.2s',
    },
    ':host([nav-style="material"]) [part="tab"][aria-selected="true"]': {
      color: 'var(--tosi-text, #1d1b20)',
    },
    ':host([nav-style="material"]) [part="tab"][aria-selected="true"] [part="indicator"]':
      { background: 'var(--tosi-tab-bar-indicator, #e8def8)' },
    ':host([nav-style="material"]) [part="label"]': {
      fontSize: '12px',
      fontWeight: '500',
    },
    ':host([nav-style="material"]) [part="tab"][aria-selected="true"] [part="label"]':
      { fontWeight: '700' },
  }
}

export const tosiTabBar =
  TosiTabBar.elementCreator() as ElementCreator<TosiTabBar>
