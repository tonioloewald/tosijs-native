// The notes example: each note is a text file in the app's folder, and may have a photo. It
// declares the capabilities it uses and no others, so a shell built for it refuses the rest.
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.example-notes',
  name: 'Notes Example',
  shortName: 'Notes',
  version: '0.4.0',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  // Its notes in iCloud Drive where the device is signed in: the same notes on an iPhone and iPad.
  // deviceBackup: the notes (the files folder) in the phone's own backup on Android too, as iOS's
  // backups already include them.
  // The App Store's page lists these, and the phone's own words in the app (Take Photo, Copy) follow
  // them. The page here is in English alone.
  languages: ['en', 'fi', 'sv'],
  capabilities: {
    // A note's photo, from an iPhone's Take Photo and its photo library. A language without its own
    // sentence (Swedish) is shown the first's.
    takePhoto: {
      en: 'Take a photo to keep with a note.',
      fi: 'Ota kuva muistiinpanon liitteeksi.',
    },
    files: true,
    cloudFiles: true,
    share: true,
    deviceBackup: true,
  },
  icon: { square: 'icon.svg', background: '#1d3557' },
  // App Store Connect's export-compliance question, answered here instead of for every build:
  // it encrypts nothing itself, and loads nothing from the network.
  usesNonExemptEncryption: false,
})
