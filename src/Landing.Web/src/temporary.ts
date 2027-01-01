// Temporary bookmarks are shown together in a section of their own, but each stays stored in its home
// group, at its place there. So a group on screen can hold fewer tiles than it does in storage. Nothing
// here counts positions: a drop names the tile to land before, and only drag/reorder.ts turns that into
// an index.

import type { Bookmark, Group } from './api.ts'

/** The temporary section's drop-zone key. Groups use their id. */
export const TEMPORARY = 'temporary'
export type Destination = number | typeof TEMPORARY

/** The board as shown: groups without their temporary bookmarks, and those together, newest first. */
export function splitBoard(groups: Group[]): { groups: Group[]; temporary: Bookmark[] } {
  return {
    groups: groups.map((g) => ({ ...g, bookmarks: g.bookmarks.filter((b) => !b.isTemporary) })),
    temporary: groups
      .flatMap((g) => g.bookmarks)
      .filter((b) => b.isTemporary)
      .sort((a, b) => b.id - a.id),
  }
}

export interface Drop {
  groupId: number
  /** null = at the end of the group. */
  beforeId: number | null
  isTemporary: boolean
}

/**
 * What dropping a bookmark somewhere means. Into the temporary section: it becomes temporary and keeps its
 * home and its place there. Into a group: it lands there and is kept. null = nothing would change.
 * `groups` is the whole board, not the split one.
 */
export function resolveDrop(
  groups: Group[],
  id: number,
  place: Destination,
  beforeId: number | null,
): Drop | null {
  const home = groups.find((g) => g.bookmarks.some((b) => b.id === id))
  if (!home) return null
  const at = home.bookmarks.findIndex((b) => b.id === id)
  const wasTemporary = home.bookmarks[at]?.isTemporary ?? false
  const after = home.bookmarks.slice(at + 1)

  if (place === TEMPORARY) {
    return wasTemporary ? null : { groupId: home.id, beforeId: after[0]?.id ?? null, isTemporary: true }
  }
  if (!wasTemporary && place === home.id) {
    // Compared with the next tile on screen: trading places with a hidden one would look like nothing.
    const nextShown = after.find((b) => !b.isTemporary)?.id ?? null
    if (beforeId === id || beforeId === nextShown) return null
  }
  return { groupId: place, beforeId, isTemporary: false }
}

/** Everywhere a bookmark can be moved to without dragging. A temporary one's home comes first. */
export function destinations(groups: Group[], b: Bookmark): { to: Destination; label: string }[] {
  const others = groups.filter((g) => g.id !== b.groupId).map((g) => ({ to: g.id, label: g.name }))
  if (!b.isTemporary) return [...others, { to: TEMPORARY, label: TEMPORARY }]
  const home = groups.filter((g) => g.id === b.groupId)
  return [...home.map((g) => ({ to: g.id, label: `back to ${g.name}` })), ...others]
}

/** The tile a bookmark comes before in the temporary section, whose order is fixed (newest first). */
export function temporaryBefore(temporary: Bookmark[], id: number): number | null {
  return temporary.find((b) => b.id < id)?.id ?? null
}

/** Searching for "tem" or more of "temporary" lists them all. Shorter would match by accident. */
export function matchesTemporary(b: Bookmark, query: string): boolean {
  const q = query.trim().toLowerCase()
  return b.isTemporary && q.length >= 3 && TEMPORARY.startsWith(q)
}
