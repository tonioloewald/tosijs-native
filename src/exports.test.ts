// The hand-written src/index.d.ts must declare exactly the runtime's exports: a name the
// runtime has and the declaration lacks is untyped for consumers, and a declared name the
// runtime lacks is a lie a consumer compiles against.
import { expect, test } from 'bun:test'
import * as runtime from './index.tjs'

test('src/index.d.ts declares every runtime export, and nothing else', async () => {
  const dts = await Bun.file(new URL('./index.d.ts', import.meta.url)).text()
  const declared = [
    ...dts.matchAll(/^export declare (?:const|function) (\w+)/gm),
  ].map((m) => m[1])
  expect(declared.sort()).toEqual(Object.keys(runtime).sort())
})
