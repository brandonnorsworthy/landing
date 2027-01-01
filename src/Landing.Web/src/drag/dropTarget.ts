// Where a dragged tile would land. Pure geometry, shared by the main board and arrange mode.

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** A place that takes tiles. The key is opaque here; groups use their id. */
export interface Zone {
  key: string
  box: Box
  /** In reading order. */
  tiles: { id: number; box: Box }[]
}

/**
 * Names the tile to land before (null: at the end) instead of a number, so it stays right when a group
 * has tiles that aren't drawn in it, or when another tab changed the order.
 */
export interface DropTarget {
  zone: string
  beforeId: number | null
}

/** Between two zones the nearest wins, up to this far; further out there is no target. */
const REACH = 40

function distance(box: Box, x: number, y: number): number {
  const dx = Math.max(box.left - x, 0, x - box.right)
  const dy = Math.max(box.top - y, 0, y - box.bottom)
  return Math.hypot(dx, dy)
}

function isBefore(tile: Box, zone: Box, x: number, y: number): boolean {
  // One column (phones): only up and down matter, wherever along the tile the finger is.
  if (tile.right - tile.left > (zone.right - zone.left) / 2) return (tile.top + tile.bottom) / 2 < y
  if (tile.bottom < y) return true
  return tile.top <= y && (tile.left + tile.right) / 2 < x
}

export function chooseTarget(
  zones: readonly Zone[],
  x: number,
  y: number,
  draggedId: number,
): DropTarget | null {
  let best: Zone | null = null
  let nearest = REACH
  for (const zone of zones) {
    const d = distance(zone.box, x, y)
    if (d < nearest || (d === 0 && best === null)) {
      best = zone
      nearest = d
    }
  }
  if (!best) return null
  const { key, box, tiles } = best
  const next = tiles.find((t) => t.id !== draggedId && !isBefore(t.box, box, x, y))
  return { zone: key, beforeId: next?.id ?? null }
}

export function sameTarget(a: DropTarget, b: DropTarget): boolean {
  return a.zone === b.zone && a.beforeId === b.beforeId
}
