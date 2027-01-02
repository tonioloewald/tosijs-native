/*#
# The look (tosijs-native/look)

  How an app looks: native on each platform. For an app built with tosijs and tosijs-ui,
  `startApp` (or `applyLook`, for an app that builds its own frame) gives it the look of the
  shell it runs in, chosen from the
  API's `target` (never from the user agent): Material on Android, Glass on iOS and macOS, and
  a plain look on the web and elsewhere.

  A look is CSS variables, light and dark: the tosi-* chain that tosijs-ui's own components
  read, so a notification or a dialog matches the app, and the app's own (--app-*) for its
  bar, cards, buttons and fields. An app passes its accent (its icon's background, say), and
  the look derives the rest from it.

  The tosi-* palette is tosijs-ui's own preset for the look (tosijs-ui/theme-presets, 1.20.3:
  Glass on Apple, Material on Android, none for the plain look), applied in light, dark and high
  contrast, so its components (notifications, dialogs, menus, fields) match in every mode. What
  this look chooses differently is written into the preset's modes: a backdrop tinted by the
  app's accent, a solid page colour (a pushed page must not show the one under it), and what the
  native controls read (bars, tabs, separators, pressed rows), which no preset has.
*/
import { elements, type TosiStyleSheet } from 'tosijs'
import { replaceStyleSheet } from 'tosijs-ui/theme'
import { TosiNotification } from 'tosijs-ui/notifications'
import { applyThemePreset, type ThemeData } from 'tosijs-ui/theme-data'
import { glassTheme, materialTheme } from 'tosijs-ui/theme-presets'
import { followTextSize } from './text-size'
import { faint, FIELD, glassTones, HINT, HINT_CLEAR, mix, muted } from './tones'

export type Look = 'material' | 'glass' | 'plain'

export const lookFor = (target: string): Look =>
  target === 'android'
    ? 'material'
    : target === 'ios' || target.startsWith('mac')
    ? 'glass'
    : 'plain'

type Vars = Record<string, string>

// A tone of the accent for dark mode: lighter, so it reads on a dark backdrop.
const lighter = (accent: string, by = 55) =>
  `color-mix(in srgb, ${accent} ${100 - by}%, white)`

function material(accent: string): { light: Vars; dark: Vars } {
  return {
    light: {
      backdrop: '#fef7ff',
      // The backdrop's colour at its top and bottom, solid (a browser's bars take them: applyLook).
      'bar-top': '#fef7ff',
      'bar-bottom': '#fef7ff',
      solid: '#fef7ff',
      'nav-style': 'material',
      'bar-scrolled': '#f3edf7',
      'tab-bar-bg': '#f3edf7',
      'tab-indicator': `color-mix(in srgb, ${accent} 22%, #f3edf7)`,
      separator: '#cac4d0',
      'row-pressed': '#1d1b201f',
      'bar-bg': '#fef7ff',
      'bar-filter': 'none',
      text: '#1d1b20',
      muted: '#49454f',
      hint: faint('#1d1b20', HINT),
      'hint-clear': muted('#1d1b20', '#fef7ff', HINT_CLEAR),
      accent,
      'on-accent': '#ffffff',
      danger: '#b3261e',
      surface: '#f7f2fa',
      'surface-filter': 'none',
      'card-radius': '12px',
      'card-shadow': '0 1px 2px #0000004d, 0 1px 3px 1px #00000026',
      'button-bg': `color-mix(in srgb, ${accent} 14%, #fef7ff)`,
      'button-text': accent,
      'button-shadow': 'none',
      'button-radius': '20px',
      'button-height': '40px',
      'button-padding': '24px',
      'button-size': '14px',
      'button-weight': '500',
      'button-tracking': '0.1px',
      big: '96px',
      'big-radius': '28px',
      'field-bg': 'transparent',
      'field-border': 'inset 0 0 0 1px #79747e',
      'field-focus': `inset 0 0 0 2px ${accent}`,
      'field-radius': '4px',
      selected: `color-mix(in srgb, ${accent} 12%, transparent)`,
      font: 'Roboto, system-ui, sans-serif',
      'title-size': '22px',
      'title-weight': '400',
      'title-tracking': '0',
      radius: '12px',
      'elevation-high': '0 4px 4px #0000004d, 0 8px 12px 6px #00000026',
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
    },
    dark: {
      backdrop: '#141218',
      'bar-top': '#141218',
      'bar-bottom': '#141218',
      solid: '#141218',
      'bar-scrolled': '#211f26',
      'tab-bar-bg': '#211f26',
      'tab-indicator': `color-mix(in srgb, ${lighter(accent)} 30%, #211f26)`,
      separator: '#49454f',
      'row-pressed': '#e6e0e91f',
      'bar-bg': '#141218',
      text: '#e6e0e9',
      muted: '#cac4d0',
      hint: faint('#e6e0e9', HINT),
      'hint-clear': muted('#e6e0e9', '#141218', HINT_CLEAR),
      accent: lighter(accent),
      'on-accent': `color-mix(in srgb, ${accent} 70%, black)`,
      danger: '#f2b8b5',
      surface: '#1d1b20',
      'button-bg': `color-mix(in srgb, ${accent} 40%, #141218)`,
      'button-text': lighter(accent, 70),
      'field-border': 'inset 0 0 0 1px #938f99',
      'field-focus': `inset 0 0 0 2px ${lighter(accent)}`,
      selected: `color-mix(in srgb, ${lighter(accent)} 16%, transparent)`,
    },
  }
}

function glass(accent: string): { light: Vars; dark: Vars } {
  const highlights = (top: string, bottom: string, drop: string) =>
    `inset 1px 1.5px 1px 0 ${top}, inset -1px -1.5px 1px 0 ${bottom}, 0 2px 6px ${drop}`
  const tones = glassTones(accent)
  return {
    light: {
      backdrop: `linear-gradient(160deg, color-mix(in srgb, ${accent} 45%, white), color-mix(in srgb, ${accent} 10%, white))`,
      'bar-top': tones.light,
      'bar-bottom': mix(accent, '#ffffff', 0.1),
      solid: '#f2f2f7',
      'nav-style': 'ios',
      'bar-scrolled': '#ffffff99',
      'tab-bar-bg': '#ffffff8c',
      'tab-indicator': '#0000000f',
      separator: '#3c3c4349',
      'row-pressed': '#0000001a',
      'bar-bg': 'transparent',
      'bar-filter': 'none',
      text: '#1d1d1f',
      // 4.5 to 1 on the backdrop too, whose top is the accent's own tint (WCAG AA: tones.ts).
      muted: tones.mutedLight,
      hint: faint('#1d1d1f', HINT),
      'hint-clear': tones.hintLight,
      accent,
      'on-accent': '#ffffff',
      danger: '#d70015',
      surface: '#ffffffb3',
      'surface-filter': 'blur(16px) saturate(1.4)',
      'card-radius': '22px',
      'card-shadow': 'inset 0 0 0 1px #ffffffcc, 0 12px 32px #00000026',
      'button-bg': '#ffffff59',
      'button-text': accent,
      'button-shadow': highlights('#ffffffb3', '#ffffff66', '#0002'),
      'button-radius': '999px',
      'button-height': '44px',
      'button-padding': '20px',
      'button-size': '17px',
      'button-weight': '600',
      'button-tracking': '-0.2px',
      big: '76px',
      'big-radius': '999px',
      'field-bg': faint('#ffffff', FIELD.light),
      'field-border': 'inset 0 0 0 1px #ffffff99',
      'field-focus': `inset 0 0 0 2px ${accent}`,
      'field-radius': '12px',
      selected: '#ffffff80',
      font: "system-ui, -apple-system, 'Helvetica Neue', sans-serif",
      'title-size': '34px',
      'title-weight': '700',
      'title-tracking': '0.4px',
      radius: '10px',
      'elevation-high': 'inset 0 0 0 1px #ffffffcc, 0 12px 32px #00000033',
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
    },
    dark: {
      backdrop: `linear-gradient(160deg, color-mix(in srgb, ${accent} ${Math.round(
        tones.share * 100
      )}%, black), #0b0f1a)`,
      'bar-top': tones.dark,
      'bar-bottom': '#0b0f1a',
      solid: '#000000',
      'bar-scrolled': '#1c1c1e99',
      // As solid as this, and the indicator as faint: over bright pictures the chosen tab's name fell
      // to 3.6 to 1 (24 December, measured with the bar's own blur drawn).
      'tab-bar-bg': '#1c1c1ebf',
      'tab-indicator': '#ffffff12',
      separator: '#54545899',
      'row-pressed': '#ffffff1f',
      text: '#f5f5f7',
      muted: tones.mutedDark,
      hint: faint('#f5f5f7', HINT),
      'hint-clear': tones.hintDark,
      accent: lighter(accent),
      'on-accent': '#000000',
      danger: '#ff6961',
      surface: '#1c1c1ecc',
      'card-shadow': 'inset 0 0 0 1px #ffffff33, 0 12px 32px #00000099',
      'button-bg': '#ffffff1a',
      'button-text': lighter(accent),
      'button-shadow': highlights('#ffffff33', '#ffffff1a', '#0006'),
      'field-bg': faint('#000000', FIELD.dark),
      'field-border': 'inset 0 0 0 1px #ffffff26',
      'field-focus': `inset 0 0 0 2px ${lighter(accent)}`,
      selected: '#ffffff1f',
      'elevation-high': 'inset 0 0 0 1px #ffffff33, 0 12px 32px #00000099',
    },
  }
}

function plain(accent: string): { light: Vars; dark: Vars } {
  return {
    light: {
      backdrop: '#f6f6f6',
      'bar-top': '#f6f6f6',
      'bar-bottom': '#f6f6f6',
      solid: '#f6f6f6',
      'nav-style': 'plain',
      'bar-scrolled': '#f6f6f6',
      'tab-bar-bg': '#ffffff',
      'tab-indicator': `color-mix(in srgb, ${accent} 12%, transparent)`,
      separator: '#0000001f',
      'row-pressed': '#0000000f',
      'bar-bg': '#f6f6f6',
      'bar-filter': 'none',
      text: '#1a1a1a',
      muted: '#5c5c5c',
      hint: faint('#1a1a1a', HINT),
      'hint-clear': muted('#1a1a1a', '#f6f6f6', HINT_CLEAR),
      accent,
      'on-accent': '#ffffff',
      danger: '#b00020',
      surface: '#ffffff',
      'surface-filter': 'none',
      'card-radius': '8px',
      'card-shadow': '0 0 0 1px #0000001a',
      'button-bg': '#ffffff',
      'button-text': accent,
      'button-shadow': 'inset 0 0 0 1px #00000033',
      'button-radius': '6px',
      'button-height': '36px',
      'button-padding': '14px',
      'button-size': '15px',
      'button-weight': '500',
      'button-tracking': '0',
      big: '64px',
      'big-radius': '999px',
      'field-bg': '#ffffff',
      'field-border': 'inset 0 0 0 1px #00000033',
      'field-focus': `inset 0 0 0 2px ${accent}`,
      'field-radius': '6px',
      selected: `color-mix(in srgb, ${accent} 10%, transparent)`,
      font: 'system-ui, sans-serif',
      'title-size': '20px',
      'title-weight': '600',
      'title-tracking': '0',
      radius: '6px',
      'elevation-high': '0 8px 24px #00000033',
      easing: 'ease',
    },
    dark: {
      backdrop: '#121212',
      'bar-top': '#121212',
      'bar-bottom': '#121212',
      solid: '#121212',
      'bar-scrolled': '#121212',
      'tab-bar-bg': '#1e1e1e',
      'tab-indicator': `color-mix(in srgb, ${lighter(
        accent
      )} 16%, transparent)`,
      separator: '#ffffff1f',
      'row-pressed': '#ffffff14',
      'bar-bg': '#121212',
      text: '#ececec',
      muted: '#a8a8a8',
      hint: faint('#ececec', HINT),
      'hint-clear': muted('#ececec', '#121212', HINT_CLEAR),
      accent: lighter(accent),
      'on-accent': '#000000',
      danger: '#ff8a80',
      surface: '#1e1e1e',
      'card-shadow': '0 0 0 1px #ffffff1f',
      'button-bg': '#1e1e1e',
      'button-text': lighter(accent),
      'button-shadow': 'inset 0 0 0 1px #ffffff33',
      'field-bg': '#1e1e1e',
      'field-border': 'inset 0 0 0 1px #ffffff33',
      'field-focus': `inset 0 0 0 2px ${lighter(accent)}`,
    },
  }
}

const LOOKS = { material, glass, plain }
const PRESETS: Record<Look, ThemeData | null> = {
  material: materialTheme,
  glass: glassTheme,
  plain: null,
}

// A look's values as the app's own custom properties (--app-*).
const appProperties = (values: Vars): Vars => {
  const out: Vars = {}
  for (const [name, value] of Object.entries(values))
    out[`--app-${name}`] = value
  return out
}

// The tosi-* values a look chooses, as a theme's mode (names without the leading dashes).
const tosiValues = (values: Vars): Vars => {
  const out: Vars = {}
  const chain: Vars = {
    radius: '--tosi-radius',
    surface: '--tosi-surface',
    'surface-filter': '--tosi-surface-filter',
    'elevation-high': '--tosi-elevation-high',
    easing: '--tosi-easing',
    backdrop: '--tosi-backdrop',
    // The base colours this look chooses over the preset's (its dark ones too),
    // and what the native controls read (./controls).
    solid: '--tosi-bg',
    text: '--tosi-text',
    muted: '--tosi-text-muted',
    accent: '--tosi-accent',
    'on-accent': '--tosi-accent-text',
    'nav-style': '--tosi-nav-style',
    'bar-scrolled': '--tosi-page-bar-scrolled',
    'tab-bar-bg': '--tosi-tab-bar-bg',
    'tab-indicator': '--tosi-tab-bar-indicator',
    separator: '--tosi-separator',
    'row-pressed': '--tosi-row-pressed',
  }
  for (const [name, property] of Object.entries(chain))
    if (values[name] != null) out[property.slice(2)] = values[name]
  return out
}

// The look's preset with what the look chooses written into its modes (they win over what the
// preset's generator derives); high contrast is generated from them.
const themeFor = (
  look: Look,
  accent: string,
  light: Vars,
  dark: Vars
): ThemeData => {
  const preset = PRESETS[look]
  return {
    ...(preset ?? {}),
    base: { accent, background: light.solid, text: light.text },
    modes: {
      ...(preset?.modes ?? {}),
      light: { ...(preset?.modes?.light ?? {}), ...tosiValues(light) },
      dark: {
        ...(preset?.modes?.dark ?? {}),
        ...tosiValues({ ...light, ...dark }),
      },
    },
  }
}

const RULES: TosiStyleSheet = {
  html: {
    // The system's text size (tosijs-native's --tosi-text-scale): what rem and unsized text are
    // measured by. 16px times it (on the web it is the browser's own default over 16).
    fontSize: 'calc(16px * var(--tosi-text-scale, 1))',
    background: 'var(--app-backdrop)',
    // Solid behind the gradient, which a browser can't take a colour from for its bars or for
    // what shows past the page's edge (after `background`, which would reset it).
    backgroundColor: 'var(--app-bar-bottom)',
    backgroundAttachment: 'fixed',
    minHeight: '100%',
    colorScheme: 'light dark',
  },
  body: {
    margin: 0,
    minHeight: '100vh',
    fontFamily: 'var(--app-font)',
    color: 'var(--app-text)',
    WebkitFontSmoothing: 'antialiased',
    WebkitTapHighlightColor: 'transparent',
    // An app's words aren't picked up by a press that lingers or a scroll that starts as one
    // (the owner, 2026-12-11: scrolling selected text): nothing is selectable, nor offers the
    // long-press menu, but fields and what is marked `.selectable` (notes, a code to type).
    WebkitUserSelect: 'none',
    userSelect: 'none',
    WebkitTouchCallout: 'none',
    // A menu wears the theme's surface and text (tosijs-ui #4813); its washes for hover, pressed
    // and the keyboard's highlight are the look's, lighter pressed than tosijs-ui's.
    _menuItemHoverBg: 'color-mix(in srgb, var(--tosi-text) 10%, transparent)',
    _menuItemActiveBg: 'color-mix(in srgb, var(--tosi-text) 18%, transparent)',
  },
  // A field is as wide as its text size makes it (some twenty characters), which at the largest was
  // wider than a phone: its page slid sideways. Never wider than what holds it; and beside other
  // things it may be narrower than its characters ask at the accessibility sizes only: at the
  // ordinary ones a control keeps its width beside a long line (the 0.11.0 review).
  'input, select, textarea': { maxWidth: '100%' },
  ':root[data-large-text] :is(input:not([type="checkbox"], [type="radio"]), select, textarea)':
    { minWidth: '0' },
  // At the accessibility text sizes a menu's words wrap, where tosijs-ui cuts them off.
  ':root[data-large-text] .tosi-menu-item': {
    height: 'auto',
    minHeight: '48px',
    lineHeight: '1.25',
    padding: '10px 8px',
  },
  ':root[data-large-text] .tosi-menu-item > span:nth-child(2)': {
    whiteSpace: 'normal',
    overflow: 'visible',
  },
  'input, textarea, [contenteditable], .selectable': {
    WebkitUserSelect: 'text',
    userSelect: 'text',
    WebkitTouchCallout: 'default',
  },
  '.app-bar': {
    position: 'sticky',
    top: 0,
    zIndex: 1,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '56px',
    padding:
      'calc(max(env(safe-area-inset-top), var(--tosi-safe-top, 0px)) + 8px) max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) 8px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
    background: 'var(--app-bar-bg)',
  },
  '.app-bar h1': {
    flex: 1,
    margin: 0,
    fontSize:
      'calc(var(--app-title-size) * min(var(--tosi-text-scale, 1), 1.5))',
    fontWeight: 'var(--app-title-weight)',
    letterSpacing: 'var(--app-title-tracking)',
    lineHeight: 1.2,
  },
  // One column whose cards never grow past it (minmax(0, …): a bare track widens to fit an
  // unbreakable word, and the card with it).
  '.app-main': {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: '16px',
    maxWidth: '40rem',
    marginInline: 'auto',
    padding:
      '8px max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) calc(24px + max(env(safe-area-inset-bottom), var(--tosi-safe-bottom, 0px))) max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
  },
  '.card': {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: '12px',
    overflowWrap: 'anywhere',
    padding: '16px',
    background: 'var(--app-surface)',
    backdropFilter: 'var(--app-surface-filter)',
    WebkitBackdropFilter: 'var(--app-surface-filter)',
    borderRadius: 'var(--app-card-radius)',
    boxShadow: 'var(--app-card-shadow)',
  },
  '.card h2': { margin: 0, fontSize: '1.0625rem', fontWeight: 600 },
  /*
    A settings page's blocks (./controls/settings.ts): its groups and an app's own cards, drawn
    alike (the owner, 2026-12-08: outlined, shadowed cards beside flat groups): flat on the
    backdrop, a group's corners, a group's margins. One centred column; two from 900px wide
    (an iPad held sideways), where one across the whole width looked absurd.
  */
  '.tosi-settings': { containerType: 'inline-size' },
  '.tosi-settings-blocks': { maxWidth: '40rem', marginInline: 'auto' },
  '.tosi-settings-blocks > *': { breakInside: 'avoid' },
  '.tosi-settings-blocks > .card': {
    margin:
      '0 max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) 24px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
    boxShadow: 'none',
    // A grouped list's corners, which follow the page's navigation style (./controls/list.ts).
    borderRadius: '12px',
  },
  'tosi-page[nav-style="ios"] .tosi-settings-blocks > .card': {
    borderRadius: '22px',
  },
  'tosi-page[nav-style="material"] .tosi-settings-blocks > .card': {
    borderRadius: '20px',
  },
  '@container (min-width: 900px)': {
    '.tosi-settings-blocks': {
      maxWidth: '76rem',
      columns: '2',
      columnGap: '0',
    },
  },
  p: { margin: 0 },
  '.muted': { color: 'var(--app-muted)', fontSize: '0.875rem' },
  '.row': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
  },
  '.row.center': { justifyContent: 'center', gap: '24px' },
  button: {
    font: 'inherit',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: 'var(--app-button-height)',
    padding: '0 var(--app-button-padding)',
    border: 0,
    borderRadius: 'var(--app-button-radius)',
    background: 'var(--app-button-bg)',
    color: 'var(--app-button-text)',
    boxShadow: 'var(--app-button-shadow)',
    fontSize: 'calc(var(--app-button-size) * var(--tosi-text-scale, 1))',
    fontWeight: 'var(--app-button-weight)',
    letterSpacing: 'var(--app-button-tracking)',
    cursor: 'pointer',
    // Pressed shows at once, and fades on release, as a native button does: eased in, a quick
    // tap was over before anything showed (the owner, 2026-12-04).
    transition:
      'transform 0.25s var(--app-easing), filter 0.25s, opacity 0.25s, box-shadow 0.25s',
    _tosiIconSize: '20px',
    _tosiIconStroke: 'currentColor',
  },
  'button:active': {
    transitionDuration: '0s',
    transform: 'scale(0.96)',
    filter: 'brightness(0.86)',
  },
  // iOS dims what is pressed.
  ':root[data-look="glass"] button:active': {
    filter: 'none',
    opacity: 0.55,
  },
  // Material lays its content colour over what is pressed, at 12%, and does not shrink it.
  ':root[data-look="material"] button:active': {
    filter: 'none',
    transform: 'none',
    // (Material's buttons have no shadow: 'none' in a list would void the declaration.)
    boxShadow:
      'inset 0 0 0 100vmax color-mix(in srgb, currentColor 12%, transparent)',
  },
  'button:disabled': { opacity: 0.4, pointerEvents: 'none' },
  'button.filled': {
    background: 'var(--app-accent)',
    color: 'var(--app-on-accent)',
  },
  'button.text': {
    background: 'transparent',
    boxShadow: 'none',
    padding: '0 12px',
  },
  'button.danger': { color: 'var(--app-danger)' },
  'button.icon': { width: 'var(--app-button-height)', padding: 0 },
  'button.big': {
    width: 'var(--app-big)',
    height: 'var(--app-big)',
    padding: 0,
    borderRadius: 'var(--app-big-radius)',
    background: 'var(--app-accent)',
    color: 'var(--app-on-accent)',
    _tosiIconSize: '36px',
  },
  // Not a checkbox or a radio, which would be as wide as its line and push the words beside it off the
  // page. By :where, so the rule is no more specific than it looks, and an app's own still wins.
  'input:where(:not([type="checkbox"], [type="radio"])), textarea': {
    font: 'inherit',
    // The page's own text, not what is around it: a label in the softer colour gave it to what was typed,
    // which in the dark was then the placeholder's exactly (the owner, 2 January 2027).
    color: 'var(--app-text)',
    width: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px',
    border: 0,
    outline: 'none',
    background: 'var(--app-field-bg)',
    boxShadow: 'var(--app-field-border)',
    borderRadius: 'var(--app-field-radius)',
  },
  // A hint: pale and slanted, so an empty field is never taken for a filled one; where the system is asked
  // for more contrast, strong enough to read on any field (tones.ts). By :where, so an app's own
  // placeholder rule still wins.
  ':where(input, textarea)::placeholder': {
    color: 'var(--app-hint)',
    fontStyle: 'italic',
    opacity: 1,
  },
  'input:focus, textarea:focus': { boxShadow: 'var(--app-field-focus)' },
  // iOS draws a date or time input as its own control, which ignores box-sizing (so the padding
  // went outside the width, 28px past the field) and adds an inner padding of its own (53px tall
  // to a text field's 44): without its native appearance it sizes as every other field, and the
  // picker still opens (#5603). Its value sits at the start, as a text field's does, and keeps a
  // line's height when empty (without it an empty date field shrank to its padding, 24px).
  'input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"]':
    {
      WebkitAppearance: 'none',
      appearance: 'none',
    },
  'input::-webkit-date-and-time-value': {
    textAlign: 'start',
    minHeight: '1lh',
  },
  select: {
    font: 'inherit',
    color: 'var(--app-text)',
    width: '100%',
    padding: '12px 14px',
    border: 0,
    background: 'var(--app-field-bg)',
    boxShadow: 'var(--app-field-border)',
    borderRadius: 'var(--app-field-radius)',
  },
  // tosijs-ui's select is a button, and its own padding (8px a side) won over the look's
  // buttons': on a pill, what it shows first sat against the curve (the owner, 2026-12-20, one
  // app's language pickers on an iPhone and an iPad). It takes the buttons' padding. `:root`
  // outranks tosijs-ui's rule, which goes in when the first select connects, after this sheet:
  // as specific as it, this lost on order (the 0.9.0 review; the catalog's check).
  // A select that shows icons starts its icon at its own variable (tosijs-ui 1.20.11, #5685),
  // 16px by default: given the buttons' padding too, so it lines up with them and with selects
  // that show none.
  ':root tosi-select': {
    _tosiSelectPadding: '0 var(--app-button-padding)',
    _tosiSelectIconPaddingStart: 'var(--app-button-padding)',
  },
  'input[type="range"], progress, input[type="checkbox"], input[type="radio"]':
    {
      accentColor: 'var(--app-accent)',
    },
  // A field's faint edge, so an off switch's track shows over any background.
  '.tosi-switch': { boxShadow: 'var(--app-field-border)' },
  'input[type="range"], progress': {
    width: '100%',
    padding: 0,
    boxShadow: 'none',
  },
  // tosijs-ui's segmented control follows the theme since 1.20.2 (#4683); the look gives it
  // its fields' background and its buttons' corners.
  'tosi-segmented': {
    _segmentedOptionsBackground: 'var(--app-field-bg)',
    _segmentedOptionsBorderRadius: 'var(--app-button-radius)',
  },
  // tosijs-ui's notifications keep clear of the system's bars and wear the theme (1.20.3,
  // #4718, #4760); an app's tab bar is the app's to say, by its height. On iOS they come in
  // at the top, as a banner does (applyLook sets the placement).
  'body:has(tosi-tab-bar)': { _notificationBottomInset: '56px' },
  ':root[data-look="material"] body:has(tosi-tab-bar)': {
    _notificationBottomInset: '80px',
  },
  // An app whose pages scroll themselves (./controls): the window never scrolls. As tall
  // as what the browser shows (inset: 0), not body's 100vh: Safari's 100vh is the viewport with its
  // toolbars hidden, 40pt taller than what it shows on an iPhone 17 Pro Max (iOS 26), more with the
  // classic bottom bar, so the tab bar at the bottom was cut off or hidden (the owner, 2026-12-07).
  'body.fills': {
    position: 'fixed',
    inset: 0,
    overflow: 'hidden',
    minHeight: 0,
  },
  // A page's content column (./controls/page.ts).
  '.page-body': {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: '16px',
    maxWidth: '40rem',
    marginInline: 'auto',
    padding:
      '8px max(16px, var(--tosi-inset-right, max(env(safe-area-inset-right), var(--tosi-safe-right, 0px)))) 24px max(16px, var(--tosi-inset-left, max(env(safe-area-inset-left), var(--tosi-safe-left, 0px))))',
  },
  // An inset list's margins are for a list on the page's backdrop, as iOS's inset-grouped lists
  // are; in a page body, which is inset already, they inset it twice, so it was 32px narrower than
  // a card beside it (#5604). The column owns the inset there, and its gap the spacing.
  '.page-body tosi-list[inset]': { margin: 0 },
  textarea: { minHeight: '12rem', resize: 'vertical' },
  '.list': {
    display: 'grid',
    gap: '2px',
    margin: 0,
    padding: 0,
    listStyle: 'none',
  },
  // tosijs marks a list bound to an empty array: the card's empty line says so instead.
  '.list.-tosi-empty-list': { display: 'none' },
  '.list button': {
    justifyContent: 'flex-start',
    width: '100%',
    background: 'transparent',
    boxShadow: 'none',
    color: 'var(--app-text)',
    fontWeight: 400,
    borderRadius: 'var(--app-field-radius)',
    padding: '0 12px',
  },
  '.list button[aria-current="true"]': {
    background: 'var(--app-selected)',
    fontWeight: 600,
  },
  '.empty': { color: 'var(--app-muted)', padding: '8px 12px' },
  // A large square in the accent, for what is playing (radio).
  '.hero': {
    display: 'grid',
    placeItems: 'center',
    justifySelf: 'center',
    width: 'min(100%, 240px)',
    aspectRatio: '1',
    borderRadius: 'var(--app-card-radius)',
    background:
      'linear-gradient(135deg, var(--app-accent), color-mix(in srgb, var(--app-accent) 45%, white))',
    color: 'white',
    _tosiIconSize: '96px',
    _tosiIconStroke: 'currentColor',
  },
  '.center': { textAlign: 'center' },
  // Numbers side by side, each over its label (trail).
  '.stats': { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  '.stats strong': {
    display: 'block',
    fontSize: '2rem',
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
  // (Not a span: tosijs renders a bound value as one.)
  '.stats small': {
    display: 'block',
    color: 'var(--app-muted)',
    fontSize: '0.875rem',
  },
  // Rows of what happened, newest first (feed).
  '.rows': { display: 'grid', margin: 0, padding: 0, listStyle: 'none' },
  '.rows.-tosi-empty-list': { display: 'none' },
  '.rows li': {
    display: 'grid',
    gap: '2px',
    padding: '10px 0',
    borderTop: '1px solid color-mix(in srgb, var(--app-text) 12%, transparent)',
  },
  '.rows li:first-child': { borderTop: 0 },
  '.rows small': { color: 'var(--app-muted)', fontSize: '0.8125rem' },
}

export type App = { look: Look; bar: HTMLElement; main: HTMLElement }

/*
  Puts the look for `target` on the page: its variables, light and dark, and the rules for the
  app's own elements (its bar, cards, buttons and fields). Returns which look it is. `startApp` calls it; an app that builds its
  own frame (the catalog, with ./controls) calls it alone.
*/
let applied: ThemeData | null = null

// The theme applyLook put on the page, for a check to try in every mode, not only the one
// the device is in (the page follows the system's, in CSS).
export const appliedTheme = () => applied

export function applyLook(target: string, accent: string): Look {
  followTextSize()
  // On the web, ?look=glass (or material) previews another platform's look in a browser.
  const asked = new URLSearchParams(globalThis.location?.search).get('look')
  const look =
    target === 'web' && asked != null && Object.hasOwn(LOOKS, asked)
      ? (asked as Look)
      : lookFor(target)
  const { light, dark } = LOOKS[look](accent)
  applied = themeFor(look, accent, light, dark)
  applyThemePreset(applied, { accent, id: 'example-theme' })
  replaceStyleSheet('example-look', {
    ':root': appProperties(light),
    '@media (prefers-color-scheme: dark)': {
      ':root': appProperties({ ...light, ...dark }),
    },
    '@media (prefers-contrast: more)': {
      ':root': { '--app-hint': 'var(--app-hint-clear)' },
    },
    ...RULES,
  })
  document.documentElement.dataset.look = look
  /*
    The browser's bars in the backdrop's colour, light and dark (Safari on an iPhone drew them white
    around a gradient it couldn't take a colour from: the page looked letterboxed, the owner,
    2026-12-07). A shell's web view has no bars and ignores it.
  */
  const themeColor = (scheme: string, color: string) => {
    const media = `(prefers-color-scheme: ${scheme})`
    let meta = document.head.querySelector(
      `meta[name="theme-color"][media="${media}"]`
    )
    if (meta == null) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'theme-color')
      meta.setAttribute('media', media)
      document.head.append(meta)
    }
    meta.setAttribute('content', color)
  }
  themeColor('light', light['bar-top'])
  themeColor('dark', { ...light, ...dark }['bar-top'])
  // A snackbar at the bottom on Android, a banner at the top on iOS and macOS. (Presses show
  // on a touch screen through applyThemePreset, since tosijs-ui 1.20.3.)
  TosiNotification.placement = look === 'glass' ? 'top' : 'bottom'
  return look
}

/*
  Puts the look for `target` on the page and builds its frame: a bar with the title (and any
  `actions`, such as an icon button) and a main column for the app's cards. Returns both.
*/
export function startApp({
  title,
  target,
  accent,
  actions = [],
}: {
  title: string
  target: string
  accent: string
  actions?: HTMLElement[]
}): App {
  const look = applyLook(target, accent)
  const { header, h1, main } = elements
  const bar = header({ class: 'app-bar' }, h1(title), ...actions) as HTMLElement
  const column = main({ class: 'app-main' }) as HTMLElement
  document.body.replaceChildren(bar, column)
  return { look, bar, main: column }
}

// A card: a titled group of the app's content.
export const card = (
  title: string | null,
  ...children: (Node | string)[]
): HTMLElement =>
  elements.section(
    { class: 'card' },
    ...(title ? [elements.h2(title)] : []),
    ...children
  ) as HTMLElement
