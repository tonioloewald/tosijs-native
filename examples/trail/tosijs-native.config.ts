// The trail example: records the route the player walks, and keeps recording when they put
// the phone away. It declares location with background, held upright, and a launch screen
// of its own; nothing else.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-trail',
  name: 'Trail Example',
  shortName: 'Trail',
  version: '0.1.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: {
    location: { reason: 'to record the route you walk', background: true },
  },
  // Held upright on a phone, as a walk is; an iPad turns (and keeps multitasking).
  orientation: { phone: 'portrait', tablet: 'any' },
  launch: {
    background: '#1b4332',
    // Darker in dark mode: the page's own backdrop there.
    darkBackground: '#0b1f17',
    image: 'mark.svg',
    fit: 'center',
    width: 120,
  },
  icon: { square: 'icon.svg', background: '#1b4332' },
})
