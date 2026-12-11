// The package must run where there is no browser: a bare JavaScript engine is all a
// platform without a web view offers (CAPABILITIES.md, decision 5). This builds the package
// as a classic script and runs the contract suite in a context that holds the language and
// `setTimeout`, and nothing else: no DOM, URL, TextEncoder, btoa or setInterval.
import { expect, test } from 'bun:test'
import vm from 'node:vm'
import { tjsBundler } from '../bin/build'

// A whole contract run takes its cases' own waits (2.3 s here, more on CI's runners): bun's
// default 5 s failed the 0.6.0 publish dry run, with the bundle built in the same budget.
const WHOLE_SUITE = 30_000

// Built once for the file (1.3 s each time); each test gets a fresh context.
let script: Promise<string> | null = null
async function bareContext() {
  script ??= (async () => {
    const built = await Bun.build({
      entrypoints: [new URL('./headless.entry.ts', import.meta.url).pathname],
      format: 'iife',
      target: 'browser',
      plugins: [tjsBundler],
    })
    if (!built.success) throw new Error(built.logs.join('\n'))
    return built.outputs[0].text()
  })()
  const context = vm.createContext({})
  // The one thing the contract suite asks of its host.
  context.setTimeout = setTimeout
  vm.runInContext(await script, context)
  return context
}

test('the host really is bare', async () => {
  const context = await bareContext()
  const missing = vm.runInContext(
    `['document', 'window', 'navigator', 'URL', 'TextEncoder', 'btoa', 'atob', 'fetch',
      'localStorage', 'setInterval', 'File', 'performance']
      .filter((name) => typeof globalThis[name] !== 'undefined')`,
    context
  )
  expect([...missing]).toEqual([])
})

test(
  'the contract passes in a bare engine, over a bridge that has nothing',
  async () => {
    const context = await bareContext()
    const report = JSON.parse(
      await vm.runInContext(
        `(async () => {
        const { runContract, webBridge, memoryStorage, memoryFiles, CONTRACT_CONFIG } = tosijsNative
        return JSON.stringify(await runContract({
          purchases: 'approve',
          make: async (capabilities = CONTRACT_CONFIG.capabilities) =>
            webBridge({ purchases: 'approve', storage: memoryStorage(), files: memoryFiles(), capabilities }),
          reopen: async (bridge) => bridge,
        }))
      })()`,
        context
      )
    )
    expect(report.filter((r: any) => r.outcome === 'failed')).toEqual([])
    const passed = report
      .filter((r: any) => r.outcome === 'passed')
      .map((r: any) => r.name)
    // The ones that used to need a browser: links, the save limits, the heartbeat.
    expect(passed).toContain(
      'openExternal refuses a link the config does not allow, naming it'
    )
    expect(passed).toContain(
      'with cloudSaves declared, a save over the cloud limits is refused as a quota error'
    )
    expect(passed).toContain(
      'a freeze nobody announced is reported as a pause and a resume'
    )
    // Bytes to base64 and text to UTF-8 and back, with none of btoa, atob or TextEncoder.
    expect(passed).toContain(
      'files round-trip bytes and text, are listed, replaced and removed'
    )
    expect(passed.length).toBeGreaterThan(25)
  },
  WHOLE_SUITE
)

test('a bare host can use the API: no heartbeat, and share answers unavailable', async () => {
  const context = await bareContext()
  const result = JSON.parse(
    await vm.runInContext(
      `(async () => {
        const { createNative, webBridge, memoryStorage, CONTRACT_CONFIG } = tosijsNative
        const native = await createNative(
          CONTRACT_CONFIG,
          webBridge({ storage: memoryStorage(), capabilities: CONTRACT_CONFIG.capabilities })
        )
        const shared = await native.share({
          text: 'hello',
          files: [{ name: 'dot.png', type: 'image/png', data: new Uint8Array([1, 2, 3, 4]) }],
        })
        return JSON.stringify({ shared, can: native.can('share'), awake: await native.keepAwake(true) })
      })()`,
      context
    )
  )
  expect(result).toEqual({
    shared: { status: 'unavailable' },
    can: false,
    awake: false,
  })
})
