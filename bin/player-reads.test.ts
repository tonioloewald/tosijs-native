/*
  Every place a shell's player is asked where it is, and what holds the answer. A player that has failed,
  or whose media service has died, still answers, and says 0: taken for the listener's place, it is
  saved over the real one. It happened in one pass (a failed item, 0.14.0) and again in its fix (a
  player made again from a dead one, the re-review). So the players are asked in one place each, which
  keeps what they last could say. A new one fails this until it is listed.
*/
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const shells = join(import.meta.dir, '../shells')
const READS: Record<string, string> = {
  'swift/Sources/TosijsNativeCore/Playback.swift: let seconds = player.currentTime().seconds':
    'position(): not once failed, and never a 0',
  'kotlin/app/src/main/java/net/tosijs/shell/Playback.kt: if (!seeking) player.currentPosition.takeIf { it > 0 }?.let { known = it / 1000.0 }':
    'position(): not once failed or ended, and never a 0',
}

test('a shell asks its player where it is in one place, which keeps the last true answer', async () => {
  const found: string[] = []
  for (const pattern of [
    'swift/{Sources,ios,mac}/**/*.swift',
    'kotlin/app/src/main/**/*.kt',
  ])
    for (const file of new Bun.Glob(pattern).scanSync(shells))
      for (const line of (await Bun.file(join(shells, file)).text()).split(
        '\n'
      ))
        if (
          /\.currentTime\(\)|\.currentPosition\b/.test(line) &&
          !/^\s*(\/\/|\*)/.test(line)
        )
          found.push(`${file}: ${line.trim()}`)
  expect(found.sort()).toEqual(Object.keys(READS).sort())
})
