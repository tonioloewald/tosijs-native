/*
  The iOS Settings app's page for an app: a Settings.bundle in the .app, made from the
  config's `settings` schema (src/settings.tjs), so the page and native.settings agree on
  every key. The Settings app stores what the player chooses in the app's UserDefaults,
  where the Swift shell reads it.

  Each setting becomes the specifier for its kind: a toggle a switch, a choice a list of
  its titles, a stepped number (an integer, or a multipleOf) with a minimum, a maximum and at
  most 25 values a list of those numbers (settingChoices), any other number with a minimum and a maximum
  a slider (under a group that carries its title, since a slider has no label of its own and
  shows no value: a page of bare sliders told the owner nothing), any other number or text a
  text field
  (with the keyboard for the kind), a readOnly setting its title and value. A titled group is
  a group; a top-level setting with a description gets a group of its own, to say it under.
*/
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { api, declares, xml, type App } from './app'

type Specifier = Record<string, unknown>

// A value as property-list XML.
function plistValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>'
  if (typeof value === 'number')
    return Number.isInteger(value)
      ? `<integer>${value}</integer>`
      : `<real>${value}</real>`
  if (typeof value === 'string') return `<string>${xml(value)}</string>`
  if (Array.isArray(value))
    return `<array>${value.map(plistValue).join('')}</array>`
  if (value != null && typeof value === 'object')
    return `<dict>${Object.entries(value)
      .map(([key, inner]) => `<key>${xml(key)}</key>${plistValue(inner)}`)
      .join('')}</dict>`
  throw new Error(`settings: ${JSON.stringify(value)} has no plist form`)
}

export async function settingsSpecifiers(app: App): Promise<Specifier[]> {
  const { settingFields, settingChoices } = await api()
  const specifiers: Specifier[] = []
  let current: string | null = null
  const shown = new Set<string>()
  for (const field of settingFields(app.shell.capabilities.settings)) {
    const setting = field.schema
    const title: string = setting.title ?? field.key.split('.').at(-1)
    // A stepped number with few values is listed (settingChoices says which).
    const listed =
      field.kind === 'number' && settingChoices(setting).length > 0
        ? settingChoices(setting)
        : null
    const slider =
      field.kind === 'number' &&
      setting.minimum != null &&
      setting.maximum != null &&
      !setting.readOnly &&
      listed == null
    // Which group the setting goes in: one of its own for a slider (the only place its title
    // can be said, even inside a titled group, where it had none), its group, one of its own
    // for a description, or none.
    const group = slider
      ? `solo:${field.key}`
      : field.group
      ? `group:${field.group.key}`
      : setting.description
      ? `solo:${field.key}`
      : null
    if (group !== current) {
      if (field.group && !slider) {
        // A group a slider interrupted carries on untitled: its title was said above.
        const again = shown.has(group!)
        shown.add(group!)
        specifiers.push({
          Type: 'PSGroupSpecifier',
          Title: again ? '' : field.group.title,
          ...(field.group.description && !again
            ? { FooterText: field.group.description }
            : {}),
        })
      }
      else if (group !== null)
        specifiers.push({
          Type: 'PSGroupSpecifier',
          Title: slider ? title : '',
          ...(setting.description ? { FooterText: setting.description } : {}),
        })
      else if (current !== null)
        specifiers.push({ Type: 'PSGroupSpecifier', Title: '' })
      current = group
    }
    const base = { Key: field.key, Title: title }
    if (setting.readOnly) {
      const choices =
        field.kind === 'choice' ? settingChoices(setting) : null
      specifiers.push({
        Type: 'PSTitleValueSpecifier',
        ...base,
        DefaultValue: choices ? setting.default : String(setting.default),
        ...(choices
          ? {
              Titles: choices.map((choice: any) => choice.title),
              Values: choices.map((choice: any) => choice.value),
            }
          : {}),
      })
    } else if (field.kind === 'toggle') {
      specifiers.push({
        Type: 'PSToggleSwitchSpecifier',
        ...base,
        DefaultValue: setting.default,
      })
    } else if (field.kind === 'choice') {
      const choices = settingChoices(setting)
      specifiers.push({
        Type: 'PSMultiValueSpecifier',
        ...base,
        DefaultValue: setting.default,
        Titles: choices.map((choice: any) => choice.title),
        Values: choices.map((choice: any) => choice.value),
      })
    } else if (listed) {
      specifiers.push({
        Type: 'PSMultiValueSpecifier',
        ...base,
        DefaultValue: setting.default,
        Titles: listed.map((choice: any) => choice.title),
        Values: listed.map((choice: any) => choice.value),
      })
    } else if (slider) {
      specifiers.push({
        Type: 'PSSliderSpecifier',
        Key: field.key,
        DefaultValue: setting.default,
        MinimumValue: setting.minimum,
        MaximumValue: setting.maximum,
      })
    } else {
      const number = field.kind === 'number'
      const plain = !number && setting.format == null
      specifiers.push({
        Type: 'PSTextFieldSpecifier',
        ...base,
        DefaultValue: String(setting.default),
        KeyboardType: number
          ? setting.type === 'integer'
            ? 'NumberPad'
            : 'DecimalPad'
          : setting.format === 'email'
          ? 'EmailAddress'
          : setting.format === 'uri'
          ? 'URL'
          : 'Alphabet',
        AutocapitalizationType: plain ? 'Sentences' : 'None',
        AutocorrectionType: plain ? 'Default' : 'No',
      })
    }
  }
  return specifiers
}

// Writes <bundle>/Settings.bundle/Root.plist when the config declares settings.
export async function iosSettingsBundle(app: App, bundle: string) {
  if (!declares(app, 'settings')) return
  const dir = join(bundle, 'Settings.bundle')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'Root.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${plistValue({
      PreferenceSpecifiers: await settingsSpecifiers(app),
    })}</plist>
`
  )
}
