/*#
# settingsPage()

  settingsPage(): the app's settings page, drawn from the same schema the system's settings
  page is made from (the iOS Settings app's, src/settings.tjs), so the two always agree. An
  app shows it where the platform has no settings page of its own (Android's App info gear,
  the Mac's Settings…, the web: native.settings.onShow says when the system asks), and
  wherever else it likes.

  Each setting is a row for its kind: a switch; a choice, which opens a page of its choices;
  a slider; a text field; a value, for a readOnly setting. A titled group is a heading over
  its own rows, with its description under them. Each row is bound to its own setting: a change
  made elsewhere (the iOS Settings app, another window) shows here, in that row and no other.
  native.settings.onChange isn't told of what the app sets itself, so a page already made follows that
  at the next change; one made after has it. It belongs in the document, not in a shadow root of your own, where
  its rows would follow nothing (tosijs binds what is in the document).

  Each group is a block in `page.blocks`, where an app adds its own (its cards, a group of its
  own), drawn as the groups are: flat on the backdrop, the same corners and margins (the owner,
  2026-12-08: cards that were outlined and shadowed beside flat groups). One column of them,
  centred; two, side by side, where the page is 900px wide or more (an iPad held sideways),
  where one column of settings across the whole width looked absurd.
*/
import { bind, elements, tosi } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import {
  settingChoices,
  settingFields,
  type Native,
  type SettingField,
  type SettingsSchema,
} from 'tosijs-native'
import { tosiPage } from './page'
import { attributesOf, labelOf } from './localized'
import { row, tosiList } from './list'
import type { TosiNavStack } from './nav-stack'

type Value = boolean | number | string

/*
  An app's settings as tosijs state: one for each `native`, so one listener, however many pages show
  them and however often one is made. A row bound to its setting hears of that one alone: in 0.12.0
  every row was written again on any change, and a slider in use jumped back as another setting
  changed. Flat, each under a name of its own ($display$size), since a state's own words (value, path)
  are names a setting may have.
*/
const states = new WeakMap<
  Native,
  { pathOf: (key: string) => string; read: () => void }
>()
let made = 0
const nameOf = (key: string) => `$${key.replace('.', '$')}`
function stateOf(native: Native) {
  const known = states.get(native)
  if (known) {
    // What the app has set itself since: onChange isn't told of it, and a page made again showed
    // what was so when the one before it was made (the 0.13.0 review).
    known.read()
    return known
  }
  const path = `tosijsNativeSettings${made++}`
  const values = () =>
    Object.fromEntries(
      Object.entries(native.settings.values()).flatMap(([key, value]) =>
        typeof value === 'object'
          ? Object.entries(value as Record<string, Value>).map(
              ([inner, each]) => [nameOf(`${key}.${inner}`), each]
            )
          : [[nameOf(key), value as Value]]
      )
    )
  const kept = (tosi({ [path]: values() }) as any)[path]
  const state = {
    pathOf: (key: string) => `${path}.${nameOf(key)}`,
    // A value written as it was tells nobody.
    read: () => {
      for (const [name, value] of Object.entries(values()))
        kept[name].value = value
    },
  }
  states.set(native, state)
  native.settings.onChange(state.read)
  return state
}

export function settingsPage({
  native,
  schema,
  stack,
  heading = 'Settings',
  large = true,
  localized = false,
  onSet,
  icons: iconsByKey = {},
}: {
  native: Native
  schema: SettingsSchema
  /** where a choice's page of choices is pushed */
  stack: TosiNavStack
  heading?: string
  large?: boolean
  /** the heading, each setting's title, group and choice are reference strings for localize */
  localized?: boolean
  /**
   * Told of each change made on this page, once it is stored. native.settings.onChange hears
   * only changes made elsewhere (the iOS Settings app, another window), by design, so an app
   * that acts on a setting listens to both.
   */
  onSet?: (key: string, value: Value) => void
  /**
   * An icon beside a setting's title, by its key (`language: () => icons.globe()`): for the few
   * a listener should find at a glance.
   */
  icons?: Record<string, () => Node>
}): HTMLElement & { blocks: HTMLElement } {
  const { div, p, span, input } = elements
  const fields = settingFields(schema)
  const valueOf = (key: string): Value =>
    key
      .split('.')
      .reduce((at: any, part) => at?.[part], native.settings.values())
  const titleOf = (field: SettingField) =>
    field.schema.title ?? field.key.split('.').at(-1)!
  // Picked from a list: a choice, or a stepped number with few values (settingChoices lists
  // them), as the iOS Settings app does; a slider said nothing of its value.
  const picked = (field: SettingField) =>
    field.kind === 'choice' ||
    (field.kind === 'number' && settingChoices(field.schema).length > 0)
  // The choice a value is, when it is one: its title, and the language that title is in, if it
  // names one (a language picker's names, each in its own language, are never translated).
  const choiceOf = (field: SettingField, value: Value) =>
    picked(field)
      ? settingChoices(field.schema).find((choice) => choice.value === value)
      : undefined

  const state = stateOf(native)
  // An element saying a setting's value: now, and whenever that setting changes. Not again when it
  // hasn't: tosijs tells everything on a path as another element is bound to it (another page made),
  // and a slider being dragged went back to what was stored (the 0.13.0 re-review).
  const says = <T extends HTMLElement>(
    element: T,
    field: SettingField,
    put: (value: Value) => void
  ): T => {
    let saying = valueOf(field.key)
    put(saying)
    return bind(element, state.pathOf(field.key), {
      toDOM: (_element, value) => {
        if (value === saying) return
        saying = value
        put(value)
      },
    })
  }
  const set = async (field: SettingField, value: Value) => {
    try {
      const stored = native.settings.set(field.key, value)
      // It is the value from here on: said now, not once the shell has answered, when a slider may
      // have been picked up again.
      state.read()
      await stored
      onSet?.(field.key, value)
    } catch (e) {
      console.warn((e as Error).message)
    }
    state.read()
  }
  // What a field was changed to, stored; then the field says what is kept, which is what it was
  // before where the schema refuses the change (text over its maximum length). Unless it has been
  // changed again meanwhile: a slider picked up again stays under the finger.
  const setFrom = async (
    field: SettingField,
    said: () => Value,
    value: Value,
    put: (value: Value) => void
  ) => {
    const asked = said()
    await set(field, value)
    if (said() === asked) put(valueOf(field.key))
  }
  // A field's name for a screen reader: its row's title.
  const named = (title: string, own = {}) =>
    attributesOf(localized, { 'aria-label': title }, own)

  const choicesPage = (field: SettingField) =>
    tosiPage(
      { heading: titleOf(field), localized },
      tosiList(
        { inset: true, style: { marginTop: '16px' } },
        ...settingChoices(field.schema).map((choice) =>
          row({
            localized: localized && !choice.lang,
            title: choice.lang
              ? span({ lang: choice.lang }, choice.title)
              : choice.title,
            value: choice.value === valueOf(field.key) ? icons.check() : span(),
            onClick: async () => {
              await set(field, choice.value)
              stack.pop()
            },
          })
        )
      )
    )

  const rowFor = (field: SettingField): HTMLElement => {
    const setting = field.schema
    const title = titleOf(field)
    const icon = iconsByKey[field.key]?.()
    if (setting.readOnly || picked(field)) {
      const value = span()
      // Written only when it changed (says): a line written with what it already says is drawn again,
      // a flicker in a page someone is reading (one app's Settings, 2026-12-21).
      says(value, field, (now) => {
        const choice = choiceOf(field, now)
        // No lang at all otherwise: lang="" would say "unknown", over the page's own.
        if (choice?.lang) value.lang = choice.lang
        else value.removeAttribute('lang')
        value.replaceChildren(
          labelOf(localized && !choice?.lang, choice?.title ?? String(now))
        )
      })
      return setting.readOnly
        ? row({ icon, title, value, localized })
        : row({
            localized,
            icon,
            title,
            value,
            opens: true,
            onClick: () => stack.push(choicesPage(field)),
          })
    }
    if (field.kind === 'toggle') {
      const toggle = input({
        type: 'checkbox',
        class: 'tosi-switch',
        ...named(title),
        onChange: () =>
          setFrom(field, () => toggle.checked, toggle.checked, put),
      }) as HTMLInputElement
      const put = (value: Value) => {
        const on = value === true
        if (toggle.checked !== on) toggle.checked = on
      }
      says(toggle, field, put)
      return row({ icon, title, value: toggle, localized })
    }
    if (
      field.kind === 'number' &&
      setting.minimum != null &&
      setting.maximum != null
    ) {
      // The value is said under the title, and follows the thumb: a slider alone says nothing
      // of what it is set to (the owner, 2026-12-04).
      const said = span({ class: 'setting-value' }) as HTMLElement
      const say = () => {
        if (said.textContent !== slider.value) said.textContent = slider.value
      }
      const slider = input({
        type: 'range',
        min: setting.minimum,
        max: setting.maximum,
        step: setting.multipleOf ?? (setting.type === 'integer' ? 1 : 'any'),
        ...named(title),
        onInput: say,
        onChange: () =>
          setFrom(field, () => slider.value, Number(slider.value), put),
      }) as HTMLInputElement
      const put = (value: Value) => {
        const at = String(value)
        if (slider.value !== at) slider.value = at
        say()
      }
      says(slider, field, put)
      return row({ icon, title, subtitle: said, value: slider, localized })
    }
    // Text, or a number with no bounds to slide between.
    const number = field.kind === 'number'
    const text = input({
      class: 'tosi-row-field',
      type:
        setting.format === 'email'
          ? 'email'
          : setting.format === 'uri'
          ? 'url'
          : 'text',
      inputMode: number
        ? setting.type === 'integer'
          ? 'numeric'
          : 'decimal'
        : undefined,
      ...(String(setting.default) === ''
        ? named(title, { placeholder: 'Not set' })
        : { ...named(title), placeholder: String(setting.default) }),
      onChange: () =>
        setFrom(
          field,
          () => text.value,
          number ? Number(text.value) : text.value,
          put
        ),
      // What changed elsewhere while it was being typed in. Only once it is left: as the window
      // loses focus WebKit blurs the field in it, half typed, and says of no change (the 0.13.0
      // review).
      onBlur: () => {
        if (document.activeElement !== text) put(valueOf(field.key))
      },
    }) as HTMLInputElement
    const put = (value: Value) => {
      const now = String(value)
      if (text.value !== now) text.value = now
    }
    says(text, field, (value) => {
      if (document.activeElement !== text) put(value)
    })
    return row({ icon, title, value: text, localized })
  }

  // The settings outside any group in one list, then each group under its heading: a block
  // each.
  const blocks = div({ class: 'tosi-settings-blocks' })
  let at = 0
  while (at < fields.length) {
    const group = fields[at].group
    const members: SettingField[] = []
    while (at < fields.length && fields[at].group?.key === group?.key)
      members.push(fields[at++])
    blocks.append(
      div(
        { class: 'tosi-settings-group' },
        ...(group
          ? [p({ class: 'tosi-list-heading' }, labelOf(localized, group.title))]
          : []),
        tosiList(
          { inset: true, style: group ? {} : { marginTop: '8px' } },
          ...members.map(rowFor)
        ),
        ...(group?.description
          ? [
              p(
                { class: 'tosi-list-footer' },
                labelOf(localized, group.description)
              ),
            ]
          : [])
      )
    )
  }

  const page = tosiPage(
    { heading, large, localized },
    div({ class: 'tosi-settings' }, blocks)
  )
  return Object.assign(page, { blocks })
}
