// native.settings.set() when the shell refuses it, over a bridge that answers late: the contract's shells
// don't refuse what the API let through.
import { expect, test } from 'bun:test'

const { createNative, defineConfig, nativeBridge, memoryStorage, memoryFiles } =
  (await import('./index.tjs' as string)) as any

test('a set() refused late takes back its own setting, and no other', async () => {
  const config = defineConfig({
    appId: 'net.tosijs.set-test',
    name: 'Set',
    products: [],
    achievements: [],
    targets: ['web'],
    capabilities: {
      settings: {
        type: 'object',
        properties: {
          volume: { type: 'number', title: 'Volume', default: 50 },
          name: { type: 'string', title: 'Name', default: '' },
        },
      },
    },
  })
  const web = nativeBridge({
    capabilities: config.capabilities,
    storage: memoryStorage(),
    files: memoryFiles(),
  })
  let refuse = (_error: Error) => {}
  const native = await createNative(config, {
    ...web,
    call: (method: string, args: any) =>
      method === 'settings.set' && args.value === 30
        ? new Promise((_done, no) => (refuse = no))
        : web.call(method, args),
  })
  const heard: string[] = []
  native.settings.onChange((keys: string[]) => heard.push(...keys), {
    own: true,
  })
  const late = native.settings.set('volume', 30)
  await native.settings.set('name', 'Bo')
  expect(native.settings.values()).toEqual({ volume: 30, name: 'Bo' })
  refuse(new Error('no'))
  await expect(late).rejects.toThrow('no')
  expect(native.settings.values()).toEqual({ volume: 50, name: 'Bo' })
  expect(heard).toEqual(['volume', 'name', 'volume'])

  // Set again since: the later one stays.
  const first = native.settings.set('volume', 30)
  await native.settings.set('volume', 40)
  refuse(new Error('no'))
  await expect(first).rejects.toThrow('no')
  expect(native.settings.values().volume).toBe(40)
})
