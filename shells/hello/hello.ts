// The hello-world page every shell loads: it builds the API over whichever bridge it finds,
// says where it is running, and runs the contract suite in place. When the shell was launched
// for a contract run (`debug.mode`), it hands the report back to the shell and the shell exits
// with it, which is how `bun run contract:tauri` reads a result from inside the web view.
import {
  createNative,
  nativeBridge,
  runContract,
  CONTRACT_CONFIG,
} from '../../src/index.tjs'

const $ = (id: string) => document.getElementById(id)!

const bridge = nativeBridge()
const native = await createNative(CONTRACT_CONFIG, bridge)
$('shell').textContent = `${native.shell} (${native.target})`
$('info').textContent = `saves survive: ${native.durability}`

const inShell = native.shell !== 'web'
const report = await runContract({
  purchases: inShell ? 'manual' : 'approve',
  make: async () => {
    if (inShell) {
      await bridge.call('debug.reset', {})
      return bridge
    }
    const { webBridge, memoryStorage } = await import('../../src/index.tjs')
    return webBridge({ purchases: 'approve', storage: memoryStorage() })
  },
  ...(inShell ? { reopen: async (b: unknown) => b } : {}),
})

for (const { name, outcome, error } of report) {
  const li = document.createElement('li')
  li.className = outcome
  li.textContent = `${outcome}: ${name}${error ? ` (${error})` : ''}`
  $('report').append(li)
}
await native.ready()

if (inShell && (await bridge.call('debug.mode', {})).contract) {
  await bridge.call('debug.report', { report })
}
