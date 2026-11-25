// The hand-written declarations must declare exactly the runtime's exports: a name the
// runtime has and the declaration lacks is untyped for consumers, and a declared name the
// runtime lacks is a lie a consumer compiles against. One check per entry point.
import { expect, test } from 'bun:test'
import * as runtime from './index.tjs'
import * as contract from './contract.tjs'

const declared = async (file: string) =>
  [
    ...(await Bun.file(new URL(file, import.meta.url)).text()).matchAll(
      /^export declare (?:const|function) (\w+)/gm
    ),
  ]
    .map((m) => m[1])
    .sort()

test('src/index.d.ts declares every runtime export, and nothing else', async () => {
  expect(await declared('./index.d.ts')).toEqual(Object.keys(runtime).sort())
})

test('src/contract.d.ts declares every export of the contract entry, and nothing else', async () => {
  expect(await declared('./contract.d.ts')).toEqual(
    Object.keys(contract).sort()
  )
})

test('the package entry carries no contract suite', () => {
  for (const name of [
    'runContract',
    'contractCases',
    'CONTRACT_CONFIG',
    'SKIP',
  ])
    expect(Object.keys(runtime)).not.toContain(name)
})
