/*
  The `localized` attribute, as tosijs-ui's own widgets have it (tosi-tabs, tosi-select…): set,
  a control's text given by the app (a tab's label, a page's title, a row's title, a setting's
  name) is a reference string for tosijs-ui's localize, shown in the listener's language and
  redrawn when it changes. Unset, text is shown as given. A control's own few words ("Back",
  "Actions") are always looked up: localize answers its input when nothing translates it.
*/
import { localize, tosiLocalized, TosiLocalized } from 'tosijs-ui/localize'

/** Text for an attribute or a textContent: translated when `localized`. */
export const textOf = (localized: boolean, ref: string): string =>
  localized && ref ? localize(ref) : ref

/** A child for some text: a <tosi-localized> (which follows the language) when `localized`. */
export const labelOf = (localized: boolean, ref: unknown): any =>
  localized && typeof ref === 'string' && ref !== '' ? tosiLocalized(ref) : ref

/**
 * Attributes given by the app (`given`, translated when `localized`) and a control's own words
 * (`own`, always looked up). They follow the language: tosijs-ui applies the map in
 * `data-tosi-localized` again when it changes, with nothing here to listen or let go.
 */
export const attributesOf = (
  localized: boolean,
  given: Record<string, string>,
  own: Record<string, string> = {}
): Record<string, string> => {
  const refs = Object.entries(localized ? { ...given, ...own } : own)
  if (refs.length === 0) return given
  return {
    ...given,
    ...Object.fromEntries(refs.map(([name, ref]) => [name, localize(ref)])),
    'data-tosi-localized': JSON.stringify(Object.fromEntries(refs)),
  }
}

/**
 * Has `render` called again whenever the language changes, while connected: tosijs-ui's
 * documented protocol ("Leveraging TosiLocalized Automatic Updates"), an instance with
 * `localeChanged` in TosiLocalized.allInstances. A component calls `start()` when connected and
 * `stop()` when disconnected.
 */
export function followLanguage(component: { queueRender(): void }) {
  const instance = {
    localeChanged: () => component.queueRender(),
    connectedCallback() {},
    disconnectedCallback() {},
  }
  return {
    start: () => {
      TosiLocalized.allInstances.add(instance)
    },
    stop: () => {
      TosiLocalized.allInstances.delete(instance)
    },
  }
}

export { localize }
