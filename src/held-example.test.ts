// The example of media.held() in src/playback.tjs, run as an app would copy it. In 0.14.0's first draft it
// saved a place nobody had played since as of now, over a later one from another device.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const source = readFileSync(join(import.meta.dir, 'playback.tjs'), 'utf8')
const example = [...source.matchAll(/```typescript\n([\s\S]*?)```/g)]
  .map((found) => found[1])
  .find((code) => code.includes('media.held()'))!

const run = async (held: unknown) => {
  const saved: unknown[] = []
  const shown: unknown[] = []
  const audio = { src: '' }
  const body = new Function(
    'native',
    'episodes',
    'showPlaying',
    'savePlace',
    'audio',
    'remembered',
    `return (async () => { ${example} })()`
  )
  await body(
    { media: { held: async () => held } },
    [{ url: 'https://a.example/1.mp3' }],
    (_: unknown, ...what: unknown[]) => shown.push(what),
    (_: unknown, ...what: unknown[]) => saved.push(what),
    audio,
    { url: 'https://a.example/remembered.mp3' }
  )
  return { saved, shown, src: audio.src }
}
const held = { src: 'https://a.example/1.mp3', position: 600, duration: 1800 }

test('a place is saved as of when the player stopped, and not at all where nothing has played', async () => {
  expect(await run({ ...held, paused: true, pausedAt: 1000 })).toEqual({
    saved: [[600, 1000]],
    shown: [[600, false]],
    src: '',
  })
  expect((await run({ ...held, paused: true, pausedAt: null })).saved).toEqual(
    []
  )
  expect((await run({ ...held, paused: false, pausedAt: null })).saved).toEqual(
    []
  )
})

test('with nothing held, what the page remembers is loaded', async () => {
  expect(await run(null)).toEqual({
    saved: [],
    shown: [],
    src: 'https://a.example/remembered.mp3',
  })
})
