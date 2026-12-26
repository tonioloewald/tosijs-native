// The web fallback's files (src/web-files.tjs) in a browser's private file system, against a
// stand-in for one that takes its time over every step, as a real one does.
import { expect, test } from 'bun:test'
import { webBridge } from './web.tjs'
import { privateFiles } from './web-files.tjs'

const step = () => new Promise((done) => setTimeout(done, 1))
const gone = () => Object.assign(Error('not found'), { name: 'NotFoundError' })
// What Chromium says of a file another page is removing at that moment.
const busy = () =>
  Object.assign(Error('no'), { name: 'NoModificationAllowedError' })

// `held`: what is on its disk, by name. Every page of one browser shares it.
function browserFiles() {
  const held = new Map<string, Uint8Array>()
  // Named by the folder, and gone by the time it is asked for.
  const vanished = new Set<string>()
  const removing = new Set<string>()
  const folder = {
    async getFileHandle(name: string, options: { create?: boolean } = {}) {
      await step()
      if (!held.has(name)) {
        if (!options.create) throw gone()
        held.set(name, new Uint8Array())
      }
      return {
        kind: 'file',
        async getFile() {
          await step()
          const bytes = held.get(name)
          if (bytes == null || vanished.has(name)) throw gone()
          return {
            size: bytes.length,
            lastModified: 1,
            arrayBuffer: async () => bytes.slice().buffer,
          }
        },
        async createWritable() {
          await step()
          let written = new Uint8Array()
          return {
            write: async (bytes: Uint8Array) => {
              written = bytes
            },
            close: async () => {
              await step()
              held.set(name, written)
            },
          }
        },
      }
    },
    async removeEntry(name: string) {
      if (removing.has(name)) throw busy()
      removing.add(name)
      await step()
      removing.delete(name)
      if (!held.delete(name)) throw gone()
    },
    async *entries() {
      for (const name of [...held.keys()]) {
        await step()
        yield [name, await folder.getFileHandle(name, { create: true })]
      }
    },
  }
  return {
    held,
    vanished,
    navigator: {
      storage: {
        getDirectory: async () => ({ getDirectoryHandle: async () => folder }),
      },
    },
  }
}

test('files used twice at once from the start are kept, not left in memory', async () => {
  const { held, navigator } = browserFiles()
  const bridge = webBridge({ capabilities: { files: true }, navigator } as any)
  await Promise.all([
    bridge.call('files.list', {}),
    bridge.call('files.write', { name: 'a.txt', base64: 'aGVq' }),
    bridge.call('files.read', { name: 'b.txt' }),
  ])
  await bridge.call('files.write', { name: 'c.txt', base64: 'aGVq' })
  expect([...held.keys()].sort()).toEqual(['a.txt', 'c.txt'])
})

test('two pages opening the files at once both keep them', async () => {
  const { navigator } = browserFiles()
  const stores = await Promise.all([
    privateFiles(navigator, 'app'),
    privateFiles(navigator, 'app'),
    privateFiles(navigator, 'app'),
  ])
  expect(stores.map((store) => store != null)).toEqual([true, true, true])
})

test('a file removed while they are listed is left out, not an error', async () => {
  const { held, vanished, navigator } = browserFiles()
  const store = await privateFiles(navigator, 'app')
  for (const name of ['a.txt', 'b.txt', 'c.txt'])
    await store.write(name, Uint8Array.from([1]))
  vanished.add('c.txt')
  // Another page's probe, and what Chromium writes beside a file being replaced.
  held.set('.probe', new Uint8Array())
  held.set('a.txt.crswap', new Uint8Array())
  // The app's own, though it is called that.
  held.set('mine.crswap', new Uint8Array())
  expect((await store.list()).map((file: any) => file.name)).toEqual([
    'a.txt',
    'b.txt',
    'mine.crswap',
  ])
})

test('with nowhere private to write, files used at once from the start share one store', async () => {
  const bridge = webBridge({
    capabilities: { files: true },
    navigator: {},
  } as any)
  await Promise.all([
    bridge.call('files.write', { name: 'a.txt', base64: 'aGVq' }),
    bridge.call('files.list', {}),
    bridge.call('files.write', { name: 'b.txt', base64: 'aGVq' }),
  ])
  const { files } = (await bridge.call('files.list', {})) as any
  expect(files.map((file: any) => file.name)).toEqual(['a.txt', 'b.txt'])
})
