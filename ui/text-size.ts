/*
  The system's text size as the page has it: tosijs-native's --tosi-text-scale, which the shells put
  on the root's style. The look and the controls follow it.
*/

// The text size in force: 1 without one.
export const textScale = (): number => {
  const value = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      '--tosi-text-scale'
    )
  )
  return Number.isFinite(value) && value > 0 ? value : 1
}

/*
  The system's accessibility text sizes (iOS's five start at 1.6; the largest ordinary one is
  1.35): `data-large-text` on the root while one is in force, for list rows (controls/list.ts) and
  menus (look.ts), which wrap their words and grow rather than cut them off, as iOS's do (#5790).
*/
const LARGE_TEXT = 1.5
let following = false
export const followTextSize = (): void => {
  if (following) return
  following = true
  const root = document.documentElement
  const draw = () =>
    root.toggleAttribute('data-large-text', textScale() >= LARGE_TEXT)
  draw()
  new MutationObserver(draw).observe(root, {
    attributes: true,
    attributeFilter: ['style'],
  })
}
