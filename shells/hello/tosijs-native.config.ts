// The hello app: the page every shell loads, which runs the contract suite in place. Its
// config is the contract's, with what a build needs added, and it is built from this file
// exactly as a consumer's app is built from theirs (`tosijs-native build`).
import { CONTRACT_CONFIG, defineConfig } from 'tosijs-native'

export default defineConfig({
  ...CONTRACT_CONFIG,
  shortName: 'tosijs hello',
  web: 'dist',
  icon: { square: '../icon/app-icon.svg', layered: '../icon/AppIcon.icon' },
})
