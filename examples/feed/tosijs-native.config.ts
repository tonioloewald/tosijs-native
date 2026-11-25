// The feed example: checks a site for changes every 15 minutes, in the background where the
// platform allows, and tells the player with a notification. It declares what that needs
// and nothing else.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-feed',
  name: 'Feed Example',
  shortName: 'Feed',
  version: '0.1.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: {
    tasks: true,
    notifications: true,
    network: ['https://tosijs.net/'],
  },
  icon: { square: 'icon.svg', background: '#264653' },
})
