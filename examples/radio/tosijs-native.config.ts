// The radio example: plays a stream of tracks that keeps going when the player leaves the
// app or locks the screen, with the system's media controls. It says what it can play, so Siri
// can be asked for a track by name, and sells one yearly subscription. No network: what it plays
// is in the app.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-radio',
  name: 'Radio Example',
  shortName: 'Radio',
  version: '0.1.0',
  products: [
    {
      id: 'radio_supporter',
      grants: ['supporter'],
      subscription: { group: 'Radio', period: 'year' },
    },
  ],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: {
    backgroundAudio: true,
    library: 'radio',
    siri: 'So you can ask for a track by name.',
  },
  icon: { square: 'icon.svg', background: '#3d2c8d' },
})
