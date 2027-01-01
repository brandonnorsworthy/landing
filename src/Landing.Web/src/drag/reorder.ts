import type { Board } from '../api.ts'

export interface Place {
  groupId: number
  /** Among the group's other bookmarks, as the server counts it. */
  index: number
  isTemporary: boolean
}

export function placeOf(board: Board, id: number): Place | null {
  for (const g of board.groups) {
    const index = g.bookmarks.findIndex((b) => b.id === id)
    const b = g.bookmarks[index]
    if (b) return { groupId: g.id, index, isTemporary: b.isTemporary }
  }
  return null
}

/** The index that puts `id` right before another bookmark of the group, or at its end. */
export function indexFor(board: Board, id: number, groupId: number, beforeId: number | null): number {
  const others = (board.groups.find((g) => g.id === groupId)?.bookmarks ?? []).filter((b) => b.id !== id)
  const at = others.findIndex((b) => b.id === beforeId)
  return at < 0 ? others.length : at
}

/** The board with one bookmark moved, or the same board if the bookmark or the group isn't on it. */
export function relocate(board: Board, id: number, { groupId, index, isTemporary }: Place): Board {
  const moving = board.groups.flatMap((g) => g.bookmarks).find((b) => b.id === id)
  if (!moving || !board.groups.some((g) => g.id === groupId)) return board
  const groups = board.groups.map((g) => {
    const bookmarks = g.bookmarks.filter((b) => b.id !== id)
    if (g.id === groupId) bookmarks.splice(Math.max(0, index), 0, { ...moving, groupId, isTemporary })
    return { ...g, bookmarks }
  })
  return { ...board, groups }
}
