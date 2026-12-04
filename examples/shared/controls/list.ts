/*
  <tosi-list> and its rows: lists in the platform's style, for tosijs list bindings, which
  virtualize them (only the rows on screen exist, so 10,000 rows cost what 15 do).

  Rows have a fixed height, which is what lets a binding virtualize: `rowHeight()` gives it,
  for the look and for rows with a subtitle or without. In a page (./page.ts) the list scrolls
  with the page, so bind it with `virtual: { height, scrollContainer: 'window' }`.

  - iOS: rows of 44px (60 with a subtitle), separators inset to the text, a chevron on rows
    that open a page, icons on coloured tiles. `inset` makes a rounded group on the backdrop,
    as Settings has.
  - Material: rows of 56px (72 with a subtitle), no separators, a plain icon, no chevron;
    `inset` makes a rounded group, as Android 16's settings have.

  `row()` makes one: a button when it does something, otherwise a div.
*/
import { ElementCreator, ElementPart, elements, withAttributes } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import { navStyle, NavStyle } from './nav-style'

const HEIGHTS: Record<NavStyle, [number, number]> = {
  ios: [44, 60],
  material: [56, 72],
  plain: [48, 64],
}

// A row's height in this look, with a subtitle or without.
export const rowHeight = (subtitle = false): number =>
  HEIGHTS[navStyle(document.documentElement)][subtitle ? 1 : 0]

type Child = ElementPart

export function row({
  icon,
  tile,
  title,
  subtitle,
  value,
  opens = false,
  onClick,
}: {
  icon?: Child
  tile?: string
  title: Child
  subtitle?: Child
  value?: Child
  opens?: boolean
  onClick?: (event: Event) => void
}): HTMLElement {
  const { button, div, span } = elements
  const make = onClick || opens ? button : div
  return make(
    {
      class: subtitle != null ? 'tosi-row two' : 'tosi-row',
      ...(make === button ? { type: 'button' } : {}),
      ...(onClick ? { onClick } : {}),
      ...(tile ? { style: { _tosiRowTile: tile } } : {}),
    },
    ...(icon != null ? [span({ class: 'tosi-row-icon' }, icon)] : []),
    span(
      { class: 'tosi-row-text' },
      span({ class: 'tosi-row-title' }, title),
      ...(subtitle != null
        ? [span({ class: 'tosi-row-subtitle' }, subtitle)]
        : [])
    ),
    ...(value != null ? [span({ class: 'tosi-row-value' }, value)] : []),
    ...(opens
      ? [span({ class: 'tosi-row-chevron' }, icons.chevronRight())]
      : [])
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
    this.queueRender()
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
      _tosiRowHeight: '48px',
      _tosiRowHeightTwo: '64px',
    },
    ':host([nav-style="ios"])': {
      _tosiRowHeight: '44px',
      _tosiRowHeightTwo: '60px',
    },
    ':host([nav-style="material"])': {
      _tosiRowHeight: '56px',
      _tosiRowHeightTwo: '72px',
    },
    ':host([inset])': {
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
      transition: 'background 0.1s',
      WebkitTapHighlightColor: 'transparent',
    },
    ':host[inset] .tosi-row': { paddingLeft: '16px', paddingRight: '16px' },
    ':host .tosi-row.two': { height: 'var(--tosi-row-height-two)' },
    ':host button.tosi-row': { cursor: 'pointer' },
    ':host button.tosi-row:active': {
      background: 'var(--tosi-row-pressed, #0000001a)',
      transform: 'none',
      filter: 'none',
    },
    ':host[nav-style="ios"] .tosi-row': { gap: '12px' },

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
    ':host .tosi-row-title': { fontSize: '16px' },
    ':host .tosi-row-subtitle, :host .tosi-row-value': {
      fontSize: '14px',
      color: 'var(--tosi-text-muted, #666)',
    },
    ':host[nav-style="ios"] .tosi-row-title': { fontSize: '17px' },
    ':host[nav-style="ios"] .tosi-row-subtitle': { fontSize: '15px' },
    ':host[nav-style="ios"] .tosi-row-value': { fontSize: '17px' },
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
      color: 'var(--tosi-text-muted, #666)',
      textAlign: 'end',
    },

    // What a group's description says, under its list.
    '.tosi-list-footer': {
      margin:
        '-16px max(32px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 24px',
      fontSize: '13px',
      color: 'var(--tosi-text-muted, #666)',
    },
    // A list's heading, above it.
    '.tosi-list-heading': {
      margin: '0',
      padding:
        '16px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 8px',
      fontSize: '14px',
      fontWeight: '500',
      color: 'var(--tosi-accent, inherit)',
    },
    ':root[data-look="glass"] .tosi-list-heading': {
      padding:
        '8px max(32px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px)))) 6px',
      fontSize: '13px',
      fontWeight: '400',
      textTransform: 'uppercase',
      color: 'var(--tosi-text-muted, #666)',
    },
  }
}

export const tosiList = TosiList.elementCreator() as ElementCreator<TosiList>
