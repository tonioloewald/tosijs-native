// The catalog example: the native controls (../shared/controls) in each platform's look, a
// tab bar over stacks of pages pushed from lists, one a 10,000-row virtual list. It declares
// no capabilities, so its shell has none.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-catalog',
  name: 'Catalog Example',
  shortName: 'Catalog',
  version: '0.1.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: {},
  icon: { square: 'icon.svg', background: '#8f3b1b' },
})
