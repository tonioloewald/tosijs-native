/*#
# settingsPage()

  settingsPage(): the app's settings page, drawn from the same schema the system's settings
  page is made from (the iOS Settings app's, src/settings.tjs), so the two always agree. An
  app shows it where the platform has no settings page of its own (Android's App info gear,
  the Mac's Settings…, the web: native.settings.onShow says when the system asks), and
  wherever else it likes.

  Each setting is a row for its kind: a switch; a choice, which opens a page of its choices;
  a slider; a text field; a value, for a readOnly setting. A titled group is a heading over
  its own rows, with its description under them. The rows follow native.settings: a change
  made elsewhere (the iOS Settings app, another window) shows here.

  Each group is a block in `page.blocks`, where an app adds its own (its cards, a group of its
  own), drawn as the groups are: flat on the backdrop, the same corners and margins (the owner,
  2026-12-08: cards that were outlined and shadowed beside flat groups). One column of them,
  centred; two, side by side, where the page is 900px wide or more (an iPad held sideways),
  where one column of settings across the whole width looked absurd.
*/
import { elements } from 'tosijs'
import { icons } from 'tosijs-ui/icons'
import {
  settingChoices,
  settingFields,
  type Native,
  type SettingField,
  type SettingsSchema,
} from 'tosijs-native'
import { tosiPage } from './page'
import { labelOf, localize, textOf } from './localized'
import { TosiLocalized } from 'tosijs-ui/localize'
import { row, tosiList } from './list'
import type { TosiNavStack } from './nav-stack'

type Value = boolean | number | string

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
  const shown = (field: SettingField, value: Value) =>
    choiceOf(field, value)?.title ?? String(value)

  // Each row's way of showing the current value, run now and on every change.
  const updates: (() => void)[] = []
  const refresh = () => updates.forEach((update) => update())
  const set = async (field: SettingField, value: Value) => {
    try {
      await native.settings.set(field.key, value)
      onSet?.(field.key, value)
    } catch (e) {
      // A value the schema refuses (text over its maximum length): the row shows what is
      // kept instead.
      console.warn((e as Error).message)
    }
    refresh()
  }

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
      // Each update writes only what changed: they all run again on any setting's change and
      // on a change of language, and a line written with what it already says is drawn again,
      // a flicker in a page someone is reading (one app's Settings, 2026-12-21).
      updates.push(() => {
        const lang = choiceOf(field, valueOf(field.key))?.lang
        // No lang at all otherwise: lang="" would say "unknown", over the page's own.
        if (lang) {
          if (value.lang !== lang) value.lang = lang
        } else if (value.hasAttribute('lang')) value.removeAttribute('lang')
        const text = textOf(
          localized && !lang,
          shown(field, valueOf(field.key))
        )
        if (value.textContent !== text) value.textContent = text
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
        'aria-label': textOf(localized, title),
        onChange: () => set(field, toggle.checked),
      }) as HTMLInputElement
      updates.push(() => {
        const on = valueOf(field.key) === true
        if (toggle.checked !== on) toggle.checked = on
      })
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
        'aria-label': textOf(localized, title),
        onInput: say,
        onChange: () => set(field, Number(slider.value)),
      }) as HTMLInputElement
      updates.push(() => {
        const at = String(valueOf(field.key))
        if (slider.value !== at) slider.value = at
        say()
      })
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
      placeholder: String(setting.default) || localize('Not set'),
      'aria-label': textOf(localized, title),
      onChange: () => set(field, number ? Number(text.value) : text.value),
    }) as HTMLInputElement
    updates.push(() => {
      const now = String(valueOf(field.key))
      if (document.activeElement !== text && text.value !== now)
        text.value = now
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

  refresh()
  native.settings.onChange(refresh)
  // The values shown follow the language too.
  if (localized)
    TosiLocalized.allInstances.add({
      localeChanged: refresh,
      connectedCallback() {},
      disconnectedCallback() {},
    })
  const page = tosiPage(
    { heading, large, localized },
    div({ class: 'tosi-settings' }, blocks)
  )
  return Object.assign(page, { blocks })
}
