/*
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

export const reducedMotion = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches
