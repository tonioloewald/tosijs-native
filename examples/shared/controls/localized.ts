/*
  The `localized` attribute, as tosijs-ui's own widgets have it (tosi-tabs, tosi-select…): set,
  a control's text given by the app (a tab's label, a page's title, a row's title, a setting's
  name) is a reference string for tosijs-ui's localize, shown in the listener's language and
  redrawn when it changes. Unset, text is shown as given. A control's own few words ("Back",
  "Actions") are always looked up: localize answers its input when nothing translates it.
*/
import { i18n, localize, tosiLocalized } from 'tosijs-ui/localize'

/** Text for an attribute or a textContent: translated when `localized`. */
export const textOf = (localized: boolean, ref: string): string =>
  localized && ref ? localize(ref) : ref

/** A child for some text: a <tosi-localized> (which follows the language) when `localized`. */
export const labelOf = (localized: boolean, ref: unknown): any =>
  localized && typeof ref === 'string' && ref !== '' ? tosiLocalized(ref) : ref

/**
 * Has `render` called again whenever the language changes, while connected: it observes
 * i18n.locale, as tosijs-ui's own updateLocalized does. A component calls `start()` when
 * connected and `stop()` when disconnected.
 */
export function followLanguage(component: { queueRender(): void }) {
  let unobserve: (() => void) | null = null
  return {
    start: () => {
      unobserve ??= i18n.locale.tosi.observe(() => component.queueRender())
    },
    stop: () => {
      unobserve?.()
      unobserve = null
    },
  }
}

export { localize }
