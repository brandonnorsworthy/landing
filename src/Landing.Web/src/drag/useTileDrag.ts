import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PressKind } from './dragMachine'
import type { DropTarget } from './dropTarget'
import { createDragEngine, type DragEngine, type DragView } from './engine'

interface Options {
  onDrop?: (id: number, target: DropTarget) => void
  onHold?: (id: number) => void
  onActive?: (active: boolean) => void
}

/**
 * Dragging for everything inside `root`. Places that take tiles carry `data-drop-zone`, tiles carry
 * `data-tile-id`, and a press on a tile calls `start`. Nothing moves until `onDrop` changes the board.
 */
export function useTileDrag(options: Options) {
  const root = useRef<HTMLDivElement>(null)
  const engine = useRef<DragEngine | null>(null)
  const [drag, setDrag] = useState<DragView | null>(null)
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    if (!root.current) return
    const made = createDragEngine(root.current, {
      onView: setDrag,
      onDrop: (id, target) => latest.current.onDrop?.(id, target),
      onHold: (id) => latest.current.onHold?.(id),
      onActive: (active) => latest.current.onActive?.(active),
    })
    engine.current = made
    return () => {
      made.destroy()
      engine.current = null
    }
  }, [])

  const start = useCallback((e: React.PointerEvent<HTMLElement>, id: number, kind: PressKind) => {
    const tile = e.currentTarget.closest<HTMLElement>('[data-tile-id]')
    if (tile) engine.current?.start(e.nativeEvent, id, tile, kind)
  }, [])
  const ownsContextMenu = useCallback(
    (e: React.MouseEvent) => engine.current?.ownsContextMenu(e.nativeEvent) ?? false,
    [],
  )

  return { root, drag, start, ownsContextMenu }
}
