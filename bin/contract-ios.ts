// The contract suite inside the Swift shell on the iOS Simulator (see bin/contract-shell.ts
// and bin/ios.ts). simctl passes SIMCTL_CHILD_* variables to the app without the prefix.
import { buildIosApp, simulator, testStoreEnvironment } from './ios'
import { runShellContract } from './contract-shell'

let udid = ''
await runShellContract({
  name: 'ios',
  build: async (hello) => {
    const bundle = await buildIosApp(hello, { debug: true })
    udid = simulator()
    Bun.spawnSync(['xcrun', 'simctl', 'install', udid, bundle])
  },
  launch: (hello) => [
    'xcrun',
    'simctl',
    'launch',
    '--console-pty',
    '--terminate-running-process',
    udid,
    hello.id,
  ],
  // With the test store's environment, the purchase cases run instead of being skipped.
  env: () => ({
    SIMCTL_CHILD_TOSIJS_NATIVE_CONTRACT: '1',
    ...testStoreEnvironment(),
  }),
})
