// The browser side of dragging a tile: pointers, touch, scrolling and the lifted tile's position.
//
// The pressed tile keeps its place in the page for the whole drag (it only becomes position: fixed).
// Touch events go to the element the finger landed on, so removing it would stop them: the page would
// start to scroll and the browser would cancel the drag.

import { HOLD_MS, step, type DragEvent, type DragState, type PressKind } from './dragMachine'
import { chooseTarget, sameTarget, type DropTarget, type Zone } from './dropTarget'

/** What the page draws: which tile is lifted, and where the slot is. */
export interface DragView {
  id: number
  target: DropTarget
  height: number
}

export interface DragCallbacks {
  onView: (view: DragView | null) => void
  onDrop: (id: number, target: DropTarget) => void
  /** A touch hold that ended without moving. */
  onHold: (id: number) => void
  /** True from the lift until the tile is down again. */
  onActive: (active: boolean) => void
}

export interface DragEngine {
  start: (e: PointerEvent, id: number, tile: HTMLElement, kind: PressKind) => void
  /** Whether a context menu event comes from a finger (or a drag) and not from someone asking for the menu. */
  ownsContextMenu: (e: MouseEvent) => boolean
  destroy: () => void
}

/** How long after the release a click still belongs to the drag. */
const CLICK_MS = 300
const EDGE = 64
const MAX_SPEED = 900
/** Moving this far toward an edge starts scrolling even if the tile was lifted inside the edge zone. */
const TOWARD = 24

interface Session {
  id: number
  tile: HTMLElement
  kind: PressKind
  pointerId: number
  touch: boolean
  startX: number
  startY: number
  x: number
  y: number
  lift: { x: number; y: number; origin: DropTarget; target: DropTarget; height: number } | null
  /** Whether scrolling up / down has been earned (see TOWARD). */
  canUp: boolean
  canDown: boolean
  /** The pointer moved or the page scrolled: the target needs working out again. Layout changes don't count. */
  dirty: boolean
  hold: number
  frame: number
  lastFrame: number
}

export function createDragEngine(root: HTMLElement, on: DragCallbacks): DragEngine {
  let state: DragState = { phase: 'idle' }
  let s: Session | null = null
  let overTimer = 0
  let lastTouch = -Infinity

  const zones = (): Zone[] =>
    Array.from(root.querySelectorAll<HTMLElement>('[data-drop-zone]'), (el) => ({
      key: el.dataset.dropZone ?? '',
      box: el.getBoundingClientRect(),
      tiles: Array.from(el.querySelectorAll<HTMLElement>('[data-tile-id]'), (t) => ({
        id: Number(t.dataset.tileId),
        box: t.getBoundingClientRect(),
      })),
    }))

  const originOf = (id: number): DropTarget | null => {
    for (const z of zones()) {
      const i = z.tiles.findIndex((t) => t.id === id)
      if (i >= 0) return { zone: z.key, beforeId: z.tiles[i + 1]?.id ?? null }
    }
    return null
  }

  const show = (p: Session) => {
    if (p.lift) on.onView({ id: p.id, target: p.lift.target, height: p.lift.height })
  }

  const lift = (p: Session) => {
    const origin = originOf(p.id)
    if (!origin) return
    const r = p.tile.getBoundingClientRect()
    p.lift = { x: p.startX, y: p.startY, origin, target: origin, height: r.height }
    const { style } = p.tile
    style.left = `${r.left}px`
    style.top = `${r.top}px`
    style.width = `${r.width}px`
    style.height = `${r.height}px`
    try {
      p.tile.setPointerCapture(p.pointerId)
    } catch {
      // the pointer is already gone; its up or cancel ends the drag
    }
    p.lastFrame = performance.now()
    p.frame = requestAnimationFrame(tick)
    on.onActive(true)
    show(p)
  }

  /** The tile goes back into the page's flow, wherever the board now draws it. */
  const putDown = (p: Session) => {
    if (!p.lift) return
    p.lift = null
    cancelAnimationFrame(p.frame)
    for (const name of ['left', 'top', 'width', 'height', 'translate']) p.tile.style.removeProperty(name)
    on.onView(null)
    on.onActive(false)
  }

  const follow = (p: Session) => {
    if (!p.lift) return
    p.tile.style.translate = `${p.x - p.lift.x}px ${p.y - p.lift.y}px`
    if (!p.dirty || state.phase !== 'dragging') return
    p.dirty = false
    const target = chooseTarget(zones(), p.x, p.y, p.id) ?? p.lift.origin
    if (sameTarget(target, p.lift.target)) return
    p.lift.target = target
    show(p)
  }

  const scrollNearEdge = (p: Session, ms: number) => {
    const bar = document.querySelector('.tab-bar')?.getBoundingClientRect().height ?? 0
    const bottom = window.innerHeight - bar
    const intoTop = EDGE - p.y
    const intoBottom = p.y - (bottom - EDGE)
    if (intoTop < 0 || p.startY - p.y > TOWARD) p.canUp = true
    if (intoBottom < 0 || p.y - p.startY > TOWARD) p.canDown = true
    const depth = intoTop > 0 && p.canUp ? -intoTop : intoBottom > 0 && p.canDown ? intoBottom : 0
    if (depth === 0) return
    const speed = Math.max(-1, Math.min(1, depth / EDGE)) * MAX_SPEED
    window.scrollBy({ top: (speed * ms) / 1000, behavior: 'instant' })
  }

  function tick(time: number) {
    if (!s?.lift) return
    if (!s.tile.isConnected) {
      // The board redrew without it (deleted or moved by something else).
      send({ type: 'cancel' })
      return
    }
    const ms = Math.min(50, Math.max(0, time - s.lastFrame))
    s.lastFrame = time
    if (state.phase === 'dragging') scrollNearEdge(s, ms)
    follow(s)
    s.frame = requestAnimationFrame(tick)
  }

  function send(event: DragEvent) {
    const next = step(state, event)
    state = next.state
    const p = s
    if (!p) return
    if (state.phase !== 'pressing') window.clearTimeout(p.hold)
    switch (next.effect) {
      case 'lift':
        lift(p)
        break
      case 'drop': {
        follow(p)
        const moved = p.lift && !sameTarget(p.lift.target, p.lift.origin) ? p.lift.target : null
        if (moved) on.onDrop(p.id, moved)
        putDown(p)
        break
      }
      case 'edit':
        putDown(p)
        on.onHold(p.id)
        break
      case 'putBack':
        putDown(p)
        break
      case undefined:
        break
    }
    if (state.phase === 'idle') finish()
  }

  /** The pointer is up (or gone): wait for the click it may still cause, then forget it. */
  const overSoon = () => {
    if (state.phase !== 'spent') return
    window.clearTimeout(overTimer)
    overTimer = window.setTimeout(() => {
      send({ type: 'over' })
    }, CLICK_MS)
  }

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== s?.pointerId) return
    s.x = e.clientX
    s.y = e.clientY
    s.dirty = true
    send({ type: 'move', x: e.clientX, y: e.clientY })
  }
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== s?.pointerId) return
    if (s.touch) lastTouch = performance.now()
    s.x = e.clientX
    s.y = e.clientY
    s.dirty = true
    send({ type: 'up' })
    overSoon()
  }
  const onPointerCancel = (e: PointerEvent) => {
    if (e.pointerId !== s?.pointerId) return
    if (s.touch) lastTouch = performance.now()
    send({ type: 'cancel' })
    overSoon()
  }
  const onLostCapture = (e: PointerEvent) => {
    // A finger's built-in capture moves from the tile's inside to the tile at the lift; that one is fine.
    if (e.target === s?.tile && s.lift) onPointerCancel(e)
  }
  const onOtherDown = (e: PointerEvent) => {
    if (state.phase === 'spent') send({ type: 'over' })
    else if (e.pointerId !== s?.pointerId) send({ type: 'cancel' })
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !s?.lift) return
    e.preventDefault()
    e.stopPropagation()
    send({ type: 'cancel' })
  }
  const onAway = () => {
    if (state.phase !== 'spent') send({ type: 'cancel' })
  }
  const onHidden = () => {
    if (document.hidden) onAway()
  }
  const onScroll = () => {
    if (s) s.dirty = true
  }
  const onClick = (e: MouseEvent) => {
    if (state.phase !== 'spent') return
    e.preventDefault()
    e.stopPropagation()
    send({ type: 'over' })
  }

  const listen = (p: Session) => {
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('pointerdown', onOtherDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('blur', onAway)
    window.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onHidden)
    p.tile.addEventListener('lostpointercapture', onLostCapture)
  }

  function finish() {
    if (!s) return
    window.clearTimeout(s.hold)
    window.clearTimeout(overTimer)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    window.removeEventListener('pointerdown', onOtherDown, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('blur', onAway)
    window.removeEventListener('scroll', onScroll)
    document.removeEventListener('visibilitychange', onHidden)
    s.tile.removeEventListener('lostpointercapture', onLostCapture)
    s = null
  }

  // On the root from the start, and not passive: added after the finger is down, some browsers ignore it.
  // Until a finger has lifted a tile it does nothing, so the page scrolls as usual.
  const onTouchMove = (e: TouchEvent) => {
    const scrolling = state.phase === 'idle' || (state.phase === 'pressing' && s?.touch)
    if (!scrolling && e.cancelable) e.preventDefault()
  }
  // Without this, the click a browser makes from the touch would land on the form the hold just opened.
  const onTouchEnd = (e: TouchEvent) => {
    if (state.phase === 'spent' && e.cancelable) e.preventDefault()
  }
  root.addEventListener('touchmove', onTouchMove, { passive: false })
  root.addEventListener('touchend', onTouchEnd, { passive: false })

  return {
    start: (e, id, tile, kind) => {
      if (s || !e.isPrimary || e.button !== 0) return
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const touch = e.pointerType === 'touch'
      const { clientX: x, clientY: y } = e
      s = {
        id,
        tile,
        kind,
        pointerId: e.pointerId,
        touch,
        startX: x,
        startY: y,
        x,
        y,
        lift: null,
        canUp: false,
        canDown: false,
        dirty: false,
        hold: 0,
        frame: 0,
        lastFrame: 0,
      }
      listen(s)
      if (touch && kind !== 'handle') {
        s.hold = window.setTimeout(() => {
          send({ type: 'held' })
        }, HOLD_MS)
      }
      send({ type: 'down', kind, touch, x, y })
    },
    ownsContextMenu: (e) =>
      s?.lift != null ||
      s?.touch === true ||
      ('pointerType' in e && e.pointerType === 'touch') ||
      performance.now() - lastTouch < 1000,
    destroy: () => {
      if (s) putDown(s)
      state = { phase: 'idle' }
      finish()
      root.removeEventListener('touchmove', onTouchMove)
      root.removeEventListener('touchend', onTouchEnd)
    },
  }
}
