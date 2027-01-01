import type { Group } from './api'

export type GroupLook = Pick<Group, 'color' | 'borderStyle' | 'background'>

/**
 * Class names for a group's <section>. Everything that draws a group uses this, so its look is the same
 * wherever the group comes from. A group with no look gets the plain "group" class and nothing else.
 */
export function groupClass(look: GroupLook): string {
  const bordered = look.borderStyle !== 'none'
  const tinted = look.background !== 'none'
  if (!bordered && !tinted) return 'group'
  const names = ['group', 'framed', `gc-${look.color}`]
  if (bordered) names.push(`bd-${look.borderStyle}`)
  if (tinted) names.push('tinted', `tint-${look.background}`)
  return names.join(' ')
}
