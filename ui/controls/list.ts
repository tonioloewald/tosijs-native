/*#
# tosi-list and row()

  `<tosi-list>` and its rows: lists in the platform's style, for tosijs list bindings, which
  virtualize them (only the rows on screen exist, so 10,000 rows cost what 15 do).

  Rows are of one height at the ordinary text sizes, and grow with their words at the accessibility
  ones. `rowHeight()` gives it, which is what lets a binding virtualize,
  for the look and for rows with a subtitle or without, grown with the system's text size
  (tosijs-native's --tosi-text-scale). In a page (./page.ts) the list scrolls with the page, and
  the text size can change while it is up, so bind it with `virtual: { height: rowHeight(),
  minHeight: rowHeight(false, 1), scrollContainer: 'window' }` (tosijs measures the rows).

  - iOS: rows of 44px (60 with a subtitle), separators inset to the text, a chevron on rows
    that open a page, icons on coloured tiles. `inset` makes a rounded group on the backdrop,
    as Settings has.
  - Material: rows of 56px (72 with a subtitle), no separators, a plain icon, no chevron;
    `inset` makes a rounded group, as Android 16's settings have.

  `row()` makes one: a button when it does something, otherwise a div.

  Swipe actions (`swipe`): the row slides aside under the finger to show actions under it, as
  in iOS's lists and Android's. `leading` actions lie under the start edge (a swipe towards the
  end shows them: the kind thing, as marking played), `trailing` under the end (a swipe towards
  the start: the drastic thing, as unfollowing). A tap on an action runs it; a swipe past half
  the row runs that side's first action at once, unless it says `full: false` (for what is hard
  to undo). A vertical drag still scrolls; a tap elsewhere, or a scroll, closes an open row.
  An action is given the row's bound list item (getListItem) and the row, and `swipe` may be a
  function of them, asked as a swipe starts (so its labels can say the item's state). The
  gesture is the row's own pointer handlers, which tosijs delegates like its onClick, so a
  bound list's rows (clones of one) all have it; a row in a plain list closes over its item.

  A swipe is a touch gesture, which VoiceOver and TalkBack keep for themselves, and a keyboard
  cannot make: so a row with swipe actions also has an Actions button, which offers them as a
  menu (tosijs-ui's). Screen readers find it after the row; it shows when the keyboard reaches
  it, and is otherwise out of sight. A button cannot hold another, so such a row is a div
  holding the row's own button (`.tosi-row-main`) and the Actions button (`.tosi-row-more`).
  The row is still the `.tosi-row`, which is styled, bound and pushed from: find it from a
  click's target with `closest('.tosi-row')`, not `closest('button')`.
*/
import {
  ElementCreator,
  ElementPart,
  elements,
  getListItem,
  withAttributes,
} from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { popMenu } from 'tosijs-ui/menu'
import { navStyle, NavStyle, drawNow } from './nav-style'
import { labelOf, localize } from './localized'
import { followTextSize, textScale } from '../text-size'

// An element's `bind` prop as tosijs types it: its props are the part with `onClick` (tosijs
// exports the parts, not its inline binding by name).
type RowBinding = Extract<
  ElementPart<HTMLElement>,
  { onClick?: unknown }
>['bind']

const HEIGHTS: Record<NavStyle, [number, number]> = {
  ios: [44, 60],
  material: [56, 72],
  plain: [48, 64],
}

/*
  A row's height in this look, with a subtitle or without, grown with larger text as the rows'
  styles grow it (never smaller than the look's, a finger's height); `scale` 1 for the look's
  own. At the system's accessibility text sizes a row's words wrap and it grows to hold them, so
  this is then its least. The text size can change while a list is up, so bind one in tosijs's variable-height
  mode, which measures the rows it builds: `virtual: { height: rowHeight(true), minHeight:
  rowHeight(true, 1), scrollContainer: 'window' }`.
*/
export const rowHeight = (subtitle = false, scale = textScale()): number =>
  HEIGHTS[navStyle(document.documentElement)][subtitle ? 1 : 0] *
  Math.max(1, scale)

// What holds a row's parts, where there are words at its end (a setting's value) and the text size
// is an accessibility one: the row itself, or its own button in a row with swipe actions. Not one
// with a switch, a field or an icon there, or nothing. (No :has() inside another: CSS drops the
// whole rule.)
const worded = (holder: string) =>
  `:root[data-large-text] :host ${holder}:has(> .tosi-row-value):not(:has(> .tosi-row-value:empty)):not(:has(> .tosi-row-value :is(input, svg, button, select)))`
const WORDED = worded('.tosi-row')
const WORDED_MAIN = worded('.tosi-row-main')
const WORDED_ANY = worded(':is(.tosi-row, .tosi-row-main)')

type Child = ElementPart

export interface SwipeAction {
  label: string
  icon?: () => Element
  /** its colour (a CSS colour); the accent if none */
  color?: string
  /** false: a long swipe does not run it (it must be tapped) */
  full?: boolean
  /** given the row's bound list item (getListItem), when it has one, and the row */
  run: (item: any, row: HTMLElement) => unknown
}
export interface Swipe {
  /** each action's label is a reference string for tosijs-ui's localize (./localized.ts) */
  localized?: boolean
  leading?: SwipeAction[]
  trailing?: SwipeAction[]
}
/** a row's swipe, or a function of its bound list item and the row, asked as a swipe starts */
export type SwipeSource =
  | Swipe
  | ((item: any, row: HTMLElement) => Swipe | null)

const itemOf = (row: HTMLElement): any => {
  try {
    return getListItem(row)
  } catch (e) {
    return undefined
  }
}

// The width an action takes when a row is left open.
const ACTION_WIDTH = 76
type Side = 'leading' | 'trailing'
const sideOf = (offset: number): Side => (offset > 0 ? 'leading' : 'trailing')

let opened: { row: HTMLElement; offset: number; swipe: Swipe } | null = null
let drag: {
  row: HTMLElement
  x: number
  y: number
  id: number
  base: number
  offset: number
  source: SwipeSource
  swipe: Swipe | null
} | null = null
let tapped: { action: HTMLElement; id: number } | null = null
// A tap that closed an open row does nothing else.
let quietUntil = 0

const longEnough = (swipe: Swipe, offset: number, width: number) => {
  const first = swipe[sideOf(offset)]?.[0]
  return (
    first != null && first.full !== false && Math.abs(offset) > width * 0.55
  )
}

// The actions under a row, made as it is swiped (not in a bound list's template).
function panels(row: HTMLElement, swipe: Swipe) {
  const { span } = elements
  const localized = swipe.localized === true
  for (const side of ['leading', 'trailing'] as Side[]) {
    row.querySelector(`:scope > .tosi-row-actions.${side}`)?.remove()
    const actions = swipe[side] ?? []
    if (actions.length === 0) continue
    row.append(
      span(
        { class: `tosi-row-actions ${side}`, 'aria-hidden': 'true' },
        ...actions.map((action, index) =>
          span(
            {
              class: 'tosi-row-action',
              'data-side': side,
              'data-index': String(index),
              style: {
                background: action.color ?? 'var(--tosi-accent, #007aff)',
              },
            },
            ...(action.icon ? [action.icon()] : []),
            span(
              { class: 'tosi-row-action-label' },
              labelOf(localized, action.label)
            )
          )
        )
      )
    )
  }
}

function place(
  row: HTMLElement,
  offset: number,
  animate: boolean,
  long = false
) {
  row.classList.toggle('tosi-row-animate', animate)
  row.classList.toggle('tosi-row-long', long)
  row.style.setProperty('--tosi-swipe', `${offset}px`)
  row.style.setProperty('--tosi-swipe-leading', `${Math.max(0, offset)}px`)
  row.style.setProperty('--tosi-swipe-trailing', `${Math.max(0, -offset)}px`)
}

function close(row: HTMLElement, animate = true) {
  place(row, 0, animate)
  if (opened?.row === row) opened = null
}

function run(row: HTMLElement, action: SwipeAction) {
  /*
    No row takes a tap for a moment after an action: on an iPhone the click a touch makes is
    aimed at whatever is under the finger when it's made, and an action that removes its row
    (Unqueue) moves the next row there first, which then played (the owner, 2026-12-06). The
    row's own hush can't cover a different row.
  */
  quietUntil = Date.now() + 700
  Promise.resolve()
    .then(() => action.run(itemOf(row), row))
    .catch((e) => console.error(e))
}

// The click that ends a swipe, or a tap on an action, is not a tap on the row.
function hush(row: HTMLElement) {
  row.dataset.swiped = '1'
  setTimeout(() => delete row.dataset.swiped, 600)
}

const hushed = (event: Event): boolean => {
  const line = (event.target as Element | null)?.closest?.(
    '.tosi-row'
  ) as HTMLElement | null
  if (line?.dataset.swiped) {
    delete line.dataset.swiped
    return true
  }
  if (Date.now() < quietUntil) return true
  if (line != null && opened?.row === line) {
    close(line)
    return true
  }
  return false
}

// An open row closes when a finger goes down anywhere else, or the page scrolls (a bound
// list may reuse the row for another item): listened for once, on the document.
let watching = false
function watchElsewhere() {
  if (watching || typeof document === 'undefined') return
  watching = true
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (opened != null && !opened.row.contains(event.target as Node)) {
        close(opened.row)
        quietUntil = Date.now() + 500
      }
    },
    true
  )
  document.addEventListener(
    'scroll',
    () => {
      if (opened != null && drag == null) close(opened.row)
    },
    true
  )
}

function swipeMove(event: PointerEvent) {
  if (drag == null || event.pointerId !== drag.id) return
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (drag.swipe == null) {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
    // Mostly up or down: a scroll, not a swipe.
    const { source, row } = drag
    const swipe =
      Math.abs(dx) <= Math.abs(dy)
        ? null
        : typeof source === 'function'
        ? source(itemOf(row), row)
        : source
    if (swipe == null) {
      drag = null
      return
    }
    drag.swipe = swipe
    if (opened != null && opened.row !== row) close(opened.row)
    panels(row, swipe)
    row.classList.add('tosi-row-swiping')
    try {
      row.setPointerCapture(event.pointerId)
    } catch (e) {
      // A pointer that has gone already.
    }
  }
  const width = drag.row.clientWidth
  let offset = Math.max(-width, Math.min(width, drag.base + dx))
  if (offset > 0 && !drag.swipe.leading?.length) offset = 0
  if (offset < 0 && !drag.swipe.trailing?.length) offset = 0
  drag.offset = offset
  place(drag.row, offset, false, longEnough(drag.swipe, offset, width))
}

function swipeEnd(event: PointerEvent) {
  if (tapped != null && event.pointerId === tapped.id) {
    const { action } = tapped
    tapped = null
    const row = action.closest('.tosi-row') as HTMLElement | null
    const swipe = row != null && opened?.row === row ? opened.swipe : null
    const chosen =
      swipe?.[action.dataset.side as Side]?.[Number(action.dataset.index)]
    if (row != null && chosen != null && event.type === 'pointerup') {
      hush(row)
      close(row)
      run(row, chosen)
    }
    return
  }
  if (drag == null || event.pointerId !== drag.id) return
  const { row, swipe, offset } = drag
  drag = null
  if (swipe == null) return
  row.classList.remove('tosi-row-swiping')
  hush(row)
  const width = row.clientWidth
  const actions = swipe[sideOf(offset)] ?? []
  const sign = offset > 0 ? 1 : -1
  if (event.type === 'pointerup' && longEnough(swipe, offset, width)) {
    place(row, sign * width, true, true)
    run(row, actions[0])
    setTimeout(() => close(row, false), 300)
  } else if (
    actions.length > 0 &&
    Math.abs(offset) > (actions.length * ACTION_WIDTH) / 2
  ) {
    const open = sign * actions.length * ACTION_WIDTH
    place(row, open, true)
    opened = { row, offset: open, swipe }
  } else close(row)
}

// A swiping row's own handlers: tosijs delegates them, so a bound list's clones have them.
const swipeHandlers = (source: SwipeSource) => ({
  onPointerdown(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const target = event.target as Element
    if (target.closest?.('.tosi-row-more')) return
    const action = target.closest?.('.tosi-row-action') as HTMLElement | null
    if (action != null) {
      tapped = { action, id: event.pointerId }
      return
    }
    const row = target.closest?.('.tosi-row') as HTMLElement | null
    if (row == null) return
    drag = {
      row,
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      base: opened?.row === row ? opened.offset : 0,
      offset: 0,
      source,
      swipe: null,
    }
  },
  onPointermove: swipeMove,
  onPointerup: swipeEnd,
  onPointercancel: swipeEnd,
})

// The swipe's actions as a menu, for those who cannot swipe (a screen reader's user, the
// keyboard): leading then trailing, each run as a tap on it would. Focus goes to the first, and
// back to the button when the menu closes with nothing chosen.
const actionsButton = (source: SwipeSource) =>
  elements.button(
    {
      class: 'tosi-row-more',
      type: 'button',
      'aria-label': localize('Actions'),
      onClick(event: Event) {
        const more = (event.target as Element).closest(
          '.tosi-row-more'
        ) as HTMLElement | null
        const line = more?.closest('.tosi-row') as HTMLElement | null
        if (more == null || line == null) return
        const swipe =
          typeof source === 'function' ? source(itemOf(line), line) : source
        const actions = [...(swipe?.leading ?? []), ...(swipe?.trailing ?? [])]
        if (actions.length === 0) return
        popMenu({
          target: more,
          localized: swipe?.localized === true,
          menuItems: actions.map((action) => ({
            caption: action.label,
            ...(action.icon ? { icon: action.icon() } : {}),
            action: () => run(line, action),
          })),
          onClose: () => {
            if (more.isConnected && document.activeElement === document.body)
              more.focus()
          },
        })
        const menus = document.querySelectorAll('.tosi-menu')
        ;(
          menus[menus.length - 1]?.querySelector(
            '[role="menuitem"]'
          ) as HTMLElement | null
        )?.focus()
      },
    },
    icons.moreHorizontal()
  )

export function row({
  icon,
  tile,
  title,
  subtitle,
  value,
  opens = false,
  onClick,
  swipe,
  localized = false,
  bind,
}: {
  icon?: Child
  tile?: string
  title: Child
  subtitle?: Child
  value?: Child
  opens?: boolean
  onClick?: (event: Event) => void
  swipe?: SwipeSource
  /** A tosijs binding on the row itself (a list item's state as a class, say). */
  bind?: RowBinding
  /** a string title and subtitle are reference strings for tosijs-ui's localize */
  localized?: boolean
}): HTMLElement {
  const { button, div, span } = elements
  const acts = onClick != null || opens
  const parts = [
    ...(icon != null ? [span({ class: 'tosi-row-icon' }, icon)] : []),
    span(
      { class: 'tosi-row-text' },
      span({ class: 'tosi-row-title' }, labelOf(localized, title)),
      ...(subtitle != null
        ? [span({ class: 'tosi-row-subtitle' }, labelOf(localized, subtitle))]
        : [])
    ),
    ...(value != null ? [span({ class: 'tosi-row-value' }, value)] : []),
    ...(opens
      ? [span({ class: 'tosi-row-chevron' }, icons.chevronRight())]
      : []),
  ]
  const classes = ['tosi-row', ...(subtitle != null ? ['two'] : [])]
  const style = {
    ...(tile ? { style: { _tosiRowTile: tile } } : {}),
    ...(bind ? { bind } : {}),
  }
  if (!swipe)
    return (acts ? button : div)(
      {
        class: classes.join(' '),
        ...(acts ? { type: 'button' } : {}),
        ...(onClick ? { onClick } : {}),
        ...style,
      },
      ...parts
    )
  watchElsewhere()
  // It ignores the click that ends a swipe, or closes it when it is open, and one on its
  // Actions button. The click is the row's, not its button's, so its edges take a tap too.
  const click = onClick
    ? (event: Event) => {
        if ((event.target as Element).closest?.('.tosi-row-more')) return
        if (!hushed(event)) onClick(event)
      }
    : null
  return div(
    {
      class: [...classes, 'tosi-swipe', ...(acts ? ['tosi-row-tap'] : [])].join(
        ' '
      ),
      ...(click ? { onClick: click } : {}),
      ...style,
      ...swipeHandlers(swipe),
    },
    ...(acts
      ? [button({ class: 'tosi-row-main', type: 'button' }, ...parts)]
      : parts),
    actionsButton(swipe)
  )
}

export class TosiList extends withAttributes({
  inset: false,
  // Reflected from the look, for the styles below.
  navStyle: '',
})<{}> {
  static preferredTagName = 'tosi-list'

  content = null

  connectedCallback(): void {
    super.connectedCallback()
    followTextSize()
    // Its rows' height is the look's (44 points on iOS): from the first frame (./nav-style.ts).
    drawNow(this)
  }

  render(): void {
    super.render()
    const style = navStyle(this)
    if (this.navStyle !== style) this.navStyle = style
  }

  static lightStyleSpec = {
    ':host': {
      display: 'block',
      margin: '0',
      padding: '0',
      // How far a row's end is from the list's: the safe area, or the look's own.
      _tosiRowEnd:
        'max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px))))',
      _tosiRowHeight: 'calc(48px * max(1, var(--tosi-text-scale, 1)))',
      _tosiRowHeightTwo: 'calc(64px * max(1, var(--tosi-text-scale, 1)))',
    },
    ':host([nav-style="ios"])': {
      _tosiRowHeight: 'calc(44px * max(1, var(--tosi-text-scale, 1)))',
      _tosiRowHeightTwo: 'calc(60px * max(1, var(--tosi-text-scale, 1)))',
    },
    ':host([nav-style="material"])': {
      _tosiRowHeight: 'calc(56px * max(1, var(--tosi-text-scale, 1)))',
      _tosiRowHeightTwo: 'calc(72px * max(1, var(--tosi-text-scale, 1)))',
    },
    ':host([inset])': {
      _tosiRowEnd: '16px',
      margin:
        '0 max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) 24px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
      borderRadius: '12px',
      overflow: 'hidden',
      background: 'var(--tosi-surface, #fff)',
      backdropFilter: 'var(--tosi-surface-filter, none)',
      WebkitBackdropFilter: 'var(--tosi-surface-filter, none)',
    },
    ':host([nav-style="ios"][inset])': { borderRadius: '22px' },
    ':host([nav-style="material"][inset])': { borderRadius: '20px' },

    ':host .tosi-row': {
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      gap: '16px',
      width: '100%',
      boxSizing: 'border-box',
      height: 'var(--tosi-row-height)',
      margin: '0',
      padding:
        '0 max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) 0 max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
      border: '0',
      borderRadius: '0',
      boxShadow: 'none',
      background: 'transparent',
      font: 'inherit',
      fontWeight: '400',
      letterSpacing: 'normal',
      color: 'var(--tosi-text, inherit)',
      textAlign: 'start',
      justifyContent: 'flex-start',
      transform: 'none',
      filter: 'none',
      // Pressed shows at once and fades on release (a quick tap showed nothing eased in).
      transition: 'background 0.3s',
      WebkitTapHighlightColor: 'transparent',
    },
    ':host[inset] .tosi-row': { paddingLeft: '16px', paddingRight: '16px' },
    ':host .tosi-row.two': { height: 'var(--tosi-row-height-two)' },
    ':host button.tosi-row': { cursor: 'pointer' },
    ':host button.tosi-row:active, :host .tosi-row.tosi-row-tap:active': {
      transitionDuration: '0s',
      background: 'var(--tosi-row-pressed, #0000001a)',
      transform: 'none',
      filter: 'none',
    },
    ':host[nav-style="ios"] .tosi-row': { gap: '12px' },

    // Swipe actions: the row's contents slide; its actions show in the space they leave.
    ':host .tosi-row.tosi-swipe': { touchAction: 'pan-y', overflow: 'hidden' },
    ':host .tosi-row.tosi-swipe > :not(.tosi-row-actions)': {
      transform: 'translateX(var(--tosi-swipe, 0px))',
    },
    ':host .tosi-row.tosi-row-animate > :not(.tosi-row-actions), :host .tosi-row.tosi-row-animate > .tosi-row-actions':
      { transition: 'transform 0.25s ease, width 0.25s ease' },
    ':host .tosi-row.tosi-row-swiping, :host button.tosi-row.tosi-row-swiping:active, :host .tosi-row.tosi-row-tap.tosi-row-swiping:active':
      { background: 'transparent' },
    // A swiping row's own button is its contents, laid out as a row's are, with nothing of a
    // button's look (the row shows it pressed). Not eased, or it would lag the finger.
    ':host .tosi-row > button.tosi-row-main': {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 'inherit',
      flex: '1',
      minWidth: '0',
      alignSelf: 'stretch',
      minHeight: '0',
      margin: '0',
      padding: '0',
      border: '0',
      borderRadius: '0',
      boxShadow: 'none',
      background: 'transparent',
      font: 'inherit',
      fontSize: 'inherit',
      fontWeight: 'inherit',
      letterSpacing: 'inherit',
      color: 'inherit',
      textAlign: 'start',
      filter: 'none',
      opacity: '1',
      transition: 'none',
      cursor: 'pointer',
      WebkitTapHighlightColor: 'transparent',
    },
    ':host .tosi-row > button.tosi-row-main:active, :host .tosi-row > button.tosi-row-main:hover':
      {
        transform: 'translateX(var(--tosi-swipe, 0px))',
        filter: 'none',
        opacity: '1',
        boxShadow: 'none',
        background: 'transparent',
      },
    // The Actions button: out of sight (but not of a screen reader) until the keyboard reaches
    // it, at the row's end. Hidden as screen-reader-only text is everywhere (a 1px clip, as
    // Bootstrap's visually-hidden and Tailwind's sr-only), the way most tried with VoiceOver.
    // Transparent at 1px, the owner reached the actions on an iPhone through the show's page
    // instead (2026-12-05). VoiceOver presses the button itself, not what is under its centre,
    // so the clip does not send the press to the row.
    ':host .tosi-row > button.tosi-row-more': {
      position: 'absolute',
      top: '50%',
      insetInlineEnd: '8px',
      width: '1px',
      height: '1px',
      minHeight: '0',
      margin: '0',
      padding: '0',
      border: '0',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      clip: 'rect(0 0 0 0)',
      clipPath: 'inset(50%)',
      borderRadius: '50%',
      boxShadow: 'none',
      background: 'var(--tosi-surface, #fff)',
      color: 'var(--tosi-accent, #007aff)',
      _tosiIconSize: '20px',
    },
    ':host .tosi-row > button.tosi-row-more:focus-visible': {
      width: '36px',
      height: '36px',
      marginTop: '-18px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      clip: 'auto',
      clipPath: 'none',
    },
    ':host .tosi-row-actions': {
      position: 'absolute',
      top: '0',
      bottom: '0',
      display: 'flex',
      overflow: 'hidden',
    },
    ':host .tosi-row-actions.leading': {
      left: '0',
      width: 'var(--tosi-swipe-leading, 0px)',
    },
    ':host .tosi-row-actions.trailing': {
      right: '0',
      width: 'var(--tosi-swipe-trailing, 0px)',
      flexDirection: 'row-reverse',
    },
    ':host .tosi-row-action': {
      flex: '1 1 0',
      minWidth: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '2px',
      overflow: 'hidden',
      color: '#fff',
      fontSize: 'calc(13px * min(var(--tosi-text-scale, 1), 1.5))',
      fontWeight: '500',
      whiteSpace: 'nowrap',
      transition: 'flex-grow 0.2s',
      _tosiIconSize: '20px',
      _tosiIconStroke: 'currentColor',
    },
    // A long swipe: the first action takes the whole width, to say it will run.
    ':host .tosi-row-long .tosi-row-action:not(:first-child)': {
      flexGrow: '0',
    },

    ':host .tosi-row-icon': {
      display: 'inline-flex',
      flex: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      color: 'var(--tosi-text-muted, #666)',
      _tosiIconSize: '24px',
      _tosiIconStroke: 'currentColor',
    },
    // iOS: a white glyph on a coloured tile.
    ':host[nav-style="ios"] .tosi-row-icon': {
      width: '29px',
      height: '29px',
      borderRadius: '7px',
      background: 'var(--tosi-row-tile, var(--tosi-accent, #007aff))',
      color: '#fff',
      _tosiIconSize: '18px',
    },
    ':host .tosi-row-text': {
      flex: '1',
      minWidth: '0',
      display: 'grid',
      gap: '1px',
    },
    ':host .tosi-row-title, :host .tosi-row-subtitle, :host .tosi-row-value': {
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    },
    ':host .tosi-row-title': {
      fontSize: 'calc(16px * var(--tosi-text-scale, 1))',
    },
    ':host .tosi-row-subtitle, :host .tosi-row-value': {
      fontSize: 'calc(14px * var(--tosi-text-scale, 1))',
      color: 'var(--tosi-text-muted, #666)',
    },
    ':host[nav-style="ios"] .tosi-row-title': {
      fontSize: 'calc(17px * var(--tosi-text-scale, 1))',
    },
    ':host[nav-style="ios"] .tosi-row-subtitle': {
      fontSize: 'calc(15px * var(--tosi-text-scale, 1))',
    },
    ':host[nav-style="ios"] .tosi-row-value': {
      fontSize: 'calc(17px * var(--tosi-text-scale, 1))',
    },
    ':host .tosi-row-value': { flex: 'none', maxWidth: '40%' },
    ':host .tosi-row-chevron': { display: 'none' },
    ':host[nav-style="ios"] .tosi-row-chevron': {
      display: 'inline-flex',
      flex: 'none',
      marginRight: '-4px',
      color: 'var(--tosi-text-muted, #3c3c434d)',
      opacity: '0.6',
      _tosiIconSize: '16px',
      _tosiIconStroke: 'currentColor',
    },

    // The accessibility text sizes: words wrap, the row grows (../text-size.ts).
    ':root[data-large-text] :host .tosi-row': {
      height: 'auto',
      minHeight: 'var(--tosi-row-height)',
      paddingTop: '12px',
      paddingBottom: '12px',
      _tosiIconSize: '32px',
    },
    ':root[data-large-text] :host .tosi-row.two': {
      height: 'auto',
      minHeight: 'var(--tosi-row-height-two)',
    },
    ':root[data-large-text] :host .tosi-row-title, :root[data-large-text] :host .tosi-row-subtitle, :root[data-large-text] :host .tosi-row-value':
      { whiteSpace: 'normal', overflowWrap: 'break-word' },
    // Words at a row's end go under its title, as iOS puts them: beside it, each had half a line.
    // The chevron keeps the row's end, inside the same inset as the words (a phone held sideways).
    [WORDED_ANY]: { flexWrap: 'wrap' as const },
    [WORDED]: { paddingRight: 'calc(var(--tosi-row-end) + 24px)' },
    [WORDED_MAIN]: { paddingRight: '24px' },
    [`${WORDED_ANY} > .tosi-row-text`]: { flex: '1 1 calc(100% - 60px)' },
    [`${WORDED_ANY} > .tosi-row-value`]: {
      flex: '1 0 100%',
      maxWidth: '100%',
      textAlign: 'start',
    },
    [`${WORDED_ANY} > .tosi-row-chevron`]: {
      position: 'absolute',
      right: 'calc(var(--tosi-row-end) - 4px)',
      top: 'calc(50% - 8px)',
      marginRight: '0',
    },
    // Its button is what a swipe slides, so its end is the button's.
    [`${WORDED_MAIN} > .tosi-row-chevron`]: { right: '-4px' },

    // iOS separators: a hairline from the text to the trailing edge, none after the last.
    ':host[nav-style="ios"] .tosi-row::after': {
      content: '""',
      position: 'absolute',
      right: '0',
      bottom: '0',
      left: '16px',
      height: '1px',
      transform: 'scaleY(0.5)',
      transformOrigin: 'bottom',
      background: 'var(--tosi-separator, #3c3c4349)',
    },
    ':host[nav-style="ios"] .tosi-row:has(.tosi-row-icon)::after': {
      left: '57px',
    },
    ':host[nav-style="ios"] .tosi-row:last-child::after, :host[nav-style="ios"] .tosi-row:has(+ :not(.tosi-row))::after':
      { display: 'none' },

    // A switch (an <input type=checkbox class=tosi-switch>): iOS's pill with a white knob,
    // green when on; Material's outlined track whose thumb grows and takes the accent.
    '.tosi-switch': {
      appearance: 'none',
      WebkitAppearance: 'none',
      position: 'relative',
      flex: 'none',
      width: '51px',
      height: '31px',
      margin: '0',
      borderRadius: '16px',
      background: 'var(--tosi-switch-off, #78788029)',
      cursor: 'pointer',
      transition: 'background 0.2s',
    },
    '.tosi-switch::before': {
      content: '""',
      position: 'absolute',
      top: '2px',
      left: '2px',
      width: '27px',
      height: '27px',
      borderRadius: '50%',
      background: '#fff',
      boxShadow: '0 3px 8px #00000026, 0 1px 1px #00000029',
      transition: 'transform 0.2s',
    },
    '.tosi-switch:checked': { background: 'var(--tosi-switch-on, #34c759)' },
    '.tosi-switch:checked::before': { transform: 'translateX(20px)' },
    ':root[data-look="material"] .tosi-switch, :root[data-look="plain"] .tosi-switch':
      {
        width: '52px',
        height: '32px',
        background: 'var(--tosi-tab-bar-bg, #e6e0e9)',
        boxShadow: 'inset 0 0 0 2px var(--tosi-text-muted, #79747e)',
      },
    ':root[data-look="material"] .tosi-switch::before, :root[data-look="plain"] .tosi-switch::before':
      {
        top: '8px',
        left: '8px',
        width: '16px',
        height: '16px',
        background: 'var(--tosi-text-muted, #79747e)',
        boxShadow: 'none',
        transition:
          'transform 0.2s, width 0.2s, height 0.2s, top 0.2s, left 0.2s',
      },
    ':root[data-look="material"] .tosi-switch:checked, :root[data-look="plain"] .tosi-switch:checked':
      { background: 'var(--tosi-accent, #6750a4)', boxShadow: 'none' },
    ':root[data-look="material"] .tosi-switch:checked::before, :root[data-look="plain"] .tosi-switch:checked::before':
      {
        top: '4px',
        left: '4px',
        width: '24px',
        height: '24px',
        background: 'var(--tosi-accent-text, #fff)',
        transform: 'translateX(20px)',
      },
    // A row's own field: a slider across it, or text at its end.
    ':host .tosi-row-value:has(input)': {
      flex: '1',
      maxWidth: '60%',
      display: 'flex',
      justifyContent: 'flex-end',
    },
    ':host .tosi-row-value:has(.tosi-switch)': { flex: 'none' },
    ':host .tosi-row input[type="range"]': { flex: '1', minWidth: '0' },
    ':host .tosi-row input.tosi-row-field': {
      flex: '1',
      minWidth: '0',
      padding: '0',
      border: '0',
      boxShadow: 'none',
      background: 'transparent',
      font: 'inherit',
      // What is typed, as in any field: in the softer colour it was its own placeholder's grey in the dark.
      color: 'var(--tosi-text, inherit)',
      textAlign: 'end',
    },

    // What a group's description says, under its list.
    '.tosi-list-footer': {
      margin:
        '-16px max(32px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 24px',
      fontSize: 'calc(13px * var(--tosi-text-scale, 1))',
      color: 'var(--tosi-text-muted, #666)',
    },
    // A list's heading, above it.
    '.tosi-list-heading': {
      margin: '0',
      padding:
        '16px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 8px',
      fontSize: 'calc(14px * var(--tosi-text-scale, 1))',
      fontWeight: '500',
      color: 'var(--tosi-accent, inherit)',
    },
    ':root[data-look="glass"] .tosi-list-heading': {
      padding:
        '8px max(32px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 6px',
      fontSize: 'calc(13px * var(--tosi-text-scale, 1))',
      fontWeight: '400',
      textTransform: 'uppercase',
      color: 'var(--tosi-text-muted, #666)',
    },
  }
}

export const tosiList = TosiList.elementCreator() as ElementCreator<TosiList>
