/*
  Colour arithmetic for the look (look.ts), and Glass's tones from an app's accent: a backdrop drawn
  from any colour an app may choose, with words on it that can be read. No page needed, so it is
  tested over every kind of accent (tones.test.ts).
*/
const HEX = /^#[0-9a-f]{6}$/i
const channels = (color: string) =>
  [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
const hexOf = (value: number) => Math.round(value).toString(16).padStart(2, '0')

/*
  Two colours mixed in sRGB, as CSS's color-mix(in srgb, a w%, b) does, as #rrggbb: what a browser
  takes where a CSS function isn't (a theme-color meta). A colour that isn't #rrggbb comes back as
  the CSS expression.
*/
export const mix = (a: string, b: string, weight: number): string => {
  if (!HEX.test(a) || !HEX.test(b))
    return `color-mix(in srgb, ${a} ${Math.round(weight * 100)}%, ${b})`
  const under = channels(b)
  return `#${channels(a)
    .map((value, i) => hexOf(value * weight + under[i] * (1 - weight)))
    .join('')}`
}

const luminance = (color: string) => {
  const [r, g, b] = channels(color).map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** How two #rrggbb colours stand out from each other, 1 to 21, by WCAG 2's formula. */
export const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

// WCAG AA for small text, and AAA, which leaves room under the text's own colour for a muted one.
const READABLE = 4.5
const CLEAR = 7

/** `text` as faint as `alpha` over `under`, or as little fainter than it as can still be read. */
export function muted(text: string, under: string, alpha: number): string {
  let kept = alpha
  while (kept < 1 && contrast(mix(text, under, kept), under) < READABLE)
    kept = Math.min(1, kept + 0.01)
  return `${text}${hexOf(kept * 255)}`
}

/**
 * Glass's tones that depend on the accent. `light` and `dark` are each backdrop's top, where it is
 * most the accent's; `share` is how much of the accent is in the dark one, 70% unless its words
 * couldn't be read on so bright a colour (a yellow's stood out 2.8 to 1).
 */
export function glassTones(accent: string) {
  const text = { light: '#1d1d1f', dark: '#f5f5f7' }
  const light = mix(accent, '#ffffff', 0.45)
  // A colour in some other notation can't be measured here: the tones that suit most.
  if (!HEX.test(accent))
    return {
      light,
      dark: mix(accent, '#000000', 0.7),
      share: 0.7,
      mutedLight: `${text.light}cc`,
      mutedDark: `${text.dark}a6`,
    }
  let share = 0.7
  while (contrast(text.dark, mix(accent, '#000000', share)) < CLEAR)
    share -= 0.01
  const dark = mix(accent, '#000000', share)
  return {
    light,
    dark,
    share,
    mutedLight: muted(text.light, light, 0xcc / 255),
    mutedDark: muted(text.dark, dark, 0xa6 / 255),
  }
}
