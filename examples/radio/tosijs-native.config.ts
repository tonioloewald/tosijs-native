// The radio example: plays a stream of tracks that keeps going when the player leaves the
// app or locks the screen, with the system's media controls. It declares background audio
// and nothing else.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-radio',
  name: 'Radio Example',
  shortName: 'Radio',
  version: '0.1.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: { backgroundAudio: true },
  icon: { square: 'icon.svg', background: '#3d2c8d' },
})
