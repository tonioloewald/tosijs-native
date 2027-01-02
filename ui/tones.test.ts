import { expect, test } from 'bun:test'
import { contrast, FIELD, glassTones, mix } from './tones'

const steps = [0, 51, 102, 153, 204, 255]
const accents = steps.flatMap((r) =>
  steps.flatMap((g) =>
    steps.map(
      (b) =>
        `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
    )
  )
)
// A colour with its transparency, as drawn over another.
const over = (color: string, under: string) =>
  mix(color.slice(0, 7), under, parseInt(color.slice(7), 16) / 255)

test("Glass's muted words can be read on its backdrop, whatever the accent", () => {
  const unread: string[] = []
  for (const accent of accents) {
    const { light, dark, mutedLight, mutedDark, hintLight, hintDark } =
      glassTones(accent)
    if (contrast(over(mutedLight, light), light) < 4.5)
      unread.push(`${accent} light`)
    if (contrast(over(mutedDark, dark), dark) < 4.5)
      unread.push(`${accent} dark`)
    const field = {
      light: mix('#ffffff', light, FIELD.light),
      dark: mix('#000000', dark, FIELD.dark),
    }
    if (contrast(over(hintLight, field.light), field.light) < 4.5)
      unread.push(`${accent} light, a placeholder`)
    if (contrast(over(hintDark, field.dark), field.dark) < 4.5)
      unread.push(`${accent} dark, a placeholder`)
    if (contrast('#f5f5f7', dark) < 7)
      unread.push(`${accent} dark, the text itself`)
  }
  expect(accents.length).toBe(216)
  expect(unread).toEqual([])
})

test('an accent whose words could be read keeps the tones it had', () => {
  for (const accent of ['#46357a', '#003580', '#5b3df5'])
    expect(glassTones(accent)).toMatchObject({
      light: mix(accent, '#ffffff', 0.45),
      dark: mix(accent, '#000000', 0.7),
      share: 0.7,
      mutedLight: '#1d1d1fcc',
      mutedDark: '#f5f5f7a6',
    })
})

test('a colour in another notation is left to CSS', () => {
  expect(glassTones('rebeccapurple').dark).toBe(
    'color-mix(in srgb, rebeccapurple 70%, #000000)'
  )
  expect(glassTones('rebeccapurple').mutedDark).toBe('#f5f5f7a6')
})
