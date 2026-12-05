// The notes example: each note is a text file in the app's folder. It declares the two
// capabilities it uses and no others, so a shell built for it refuses the rest.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-notes',
  name: 'Notes Example',
  shortName: 'Notes',
  version: '0.3.1',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: { files: true, share: true },
  icon: { square: 'icon.svg', background: '#1d3557' },
  // App Store Connect's export-compliance question, answered here instead of for every build:
  // it encrypts nothing itself, and loads nothing from the network.
  usesNonExemptEncryption: false,
})
