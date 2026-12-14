// The catalog example: the native controls (tosijs-native/controls) in each platform's look, a
// tab bar over stacks of pages pushed from lists, one a 10,000-row virtual list, and its
// settings, declared as a schema: on iOS they are also its page in the Settings app. It
// declares nothing else, so its shell has nothing else.
import { defineConfig } from 'tosijs-native'
import { s } from 'tosijs-schema'

export default defineConfig({
  appId: 'net.tosijs.example-catalog',
  name: 'Catalog Example',
  shortName: 'Catalog',
  version: '0.1.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: {
    settings: s.object({
      appearance: s
        .union([
          s.const('auto').title('Automatic'),
          s.const('light').title('Light'),
          s.const('dark').title('Dark'),
        ])
        .title('Appearance')
        .default('auto'),
      sounds: s.boolean.title('Sounds').default(true),
      volume: s.number.min(0).max(100).title('Volume').default(70),
      nickname: s.string.max(24).title('Nickname').default(''),
      display: s
        .object({
          textSize: s.integer.min(1).max(5).title('Text size').default(3),
          bold: s.boolean.title('Bold text').default(false),
        })
        .title('Display')
        .describe('How the catalog draws its text.'),
      version: s.string
        .meta({ readOnly: true })
        .title('Version')
        .default('0.1.0'),
    }),
  },
  icon: { square: 'icon.svg', background: '#8f3b1b' },
})
