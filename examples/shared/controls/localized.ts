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
