// The contract suite inside the Swift shell on the iOS Simulator (see bin/contract-shell.ts
// and bin/ios.ts). simctl passes SIMCTL_CHILD_* variables to the app without the prefix.
import { APP, BUNDLE_ID, buildIosApp, simulator } from './ios'
import { runShellContract } from './contract-shell'

let udid = ''
await runShellContract({
  name: 'ios',
  build: async () => {
    await buildIosApp()
    udid = simulator()
    Bun.spawnSync(['xcrun', 'simctl', 'install', udid, APP])
  },
  get launch() {
    return [
      'xcrun',
      'simctl',
      'launch',
      '--console-pty',
      '--terminate-running-process',
      udid,
      BUNDLE_ID,
    ]
  },
  env: { SIMCTL_CHILD_TOSIJS_NATIVE_CONTRACT: '1' },
})
