import type { Group } from './api'

export type GroupLook = Pick<Group, 'color' | 'borderStyle'>

/**
 * Class names for a group's <section>. Everything that draws a group uses this, so its look is the same
 * wherever the group comes from. A group with no look gets the plain "group" class and nothing else.
 */
export function groupClass(look: GroupLook): string {
  if (look.borderStyle === 'none') return 'group'
  return `group framed gc-${look.color} bd-${look.borderStyle}`
}
