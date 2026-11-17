// The way a previous or next caret points on screen: the shape it is drawn with, turned round in a right-to-left page
// when the icon asks for it with `data-mirror="rtl"` (ui.css mirrors exactly those, D445). jsdom has no layout, so
// this reads the two facts the stylesheet works from.
export function pointsTo(svg: Element): 'left' | 'right' {
  const drawn = svg.getAttribute('data-icon') === 'caret-left' ? 'left' : 'right';
  const mirrored = document.documentElement.dir === 'rtl' && svg.getAttribute('data-mirror') === 'rtl';
  if (!mirrored) return drawn;
  return drawn === 'left' ? 'right' : 'left';
}
