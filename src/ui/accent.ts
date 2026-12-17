// Label and folder colours. Orca's components take no colour of their own, so a colour shows as a
// coloured circle character in front of the name: it draws in a tree row, a menu, a checkbox and a
// badge alike. Every place that offers a colour also names it, so nothing relies on colour alone.
import { ACCENT_COLORS } from '../model'
import type { AccentColor } from '../protocol'

const DOT: Record<AccentColor, string> = {
  red: '🔴',
  orange: '🟠',
  yellow: '🟡',
  green: '🟢',
  blue: '🔵',
  purple: '🟣',
  brown: '🟤'
}

const NAME: Record<AccentColor, string> = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  brown: 'Brown'
}

/** The value a colour menu uses for no colour. */
export const DEFAULT_COLOR = 'default'

export function colorName(color: AccentColor | undefined): string {
  return color ? NAME[color] : 'Default'
}

/** A name with its colour's circle in front, or the name alone for the default. */
export function dotted(name: string, color: AccentColor | undefined): string {
  return color ? `${DOT[color]} ${name}` : name
}

/** A label as a chip reads it: `#name`, with its colour. */
export function labelText(name: string, color: AccentColor | undefined): string {
  return dotted(`#${name}`, color)
}

export const COLOR_OPTIONS = [
  { value: DEFAULT_COLOR, label: 'Default' },
  ...ACCENT_COLORS.map((color) => ({ value: color, label: `${DOT[color]} ${NAME[color]}` }))
]
