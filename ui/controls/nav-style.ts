/*#
# navStyle(): which platform a control follows

  Which platform's conventions a control follows: 'ios', 'material' or 'plain'.

  Read from the CSS property --tosi-nav-style, which the look sets on the page (a tosijs-ui
  preset could set it the same way), so a control behaves as the look it is drawn in. It is
  behaviour as well as style: iOS has large titles, back buttons that name the page they go
  back to, a swipe from the left edge to go back and pages that slide over each other;
  Material has a small bar with the title at the start, a back arrow, and pages that pass each
  other with a short slide and a fade.
*/
export type NavStyle = 'ios' | 'material' | 'plain'

export function navStyle(element: Element): NavStyle {
  const value = getComputedStyle(element)
    .getPropertyValue('--tosi-nav-style')
    .trim()
  return value === 'ios' || value === 'material' ? value : 'plain'
}

/*
  A control drawn in its look from its first frame: its render, which reads the look and sets the
  attributes its styles follow, run now, as it is connected, not queued for the next animation
  frame, which painted it once in the bare styles (the podcast app's launch: the page bar's small
  title beside the large one, then fading). And `drawn` once it has been painted so, two frames
  on: a control holds its transitions until then, or a change of look in that first render
  animates from the bare style.
*/
export function drawNow(control: HTMLElement & { render(): void }) {
  control.render()
  if (control.hasAttribute('drawn')) return
  requestAnimationFrame(() =>
    requestAnimationFrame(() => control.setAttribute('drawn', ''))
  )
}

export const reducedMotion = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches
