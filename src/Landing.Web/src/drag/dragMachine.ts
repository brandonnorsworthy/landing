// The stages of one press on a tile, without any DOM. The engine feeds it events and carries out the effects.

/** tile: press, then drag. handle: lifts at once. hold: no dragging, a touch hold opens edit (search results). */
export type PressKind = 'tile' | 'handle' | 'hold'

export type DragState =
  | { phase: 'idle' }
  | { phase: 'pressing'; kind: PressKind; touch: boolean; x: number; y: number }
  | { phase: 'lifted'; kind: PressKind; x: number; y: number }
  | { phase: 'dragging' }
  /** Finished, but the button may still be down and a click may still follow. */
  | { phase: 'spent' }

export type DragEvent =
  | { type: 'down'; kind: PressKind; touch: boolean; x: number; y: number }
  | { type: 'held' }
  | { type: 'move'; x: number; y: number }
  | { type: 'up' }
  | { type: 'cancel' }
  | { type: 'over' }

export type DragEffect = 'lift' | 'drop' | 'edit' | 'putBack'

export interface Step {
  state: DragState
  effect?: DragEffect
}

export const HOLD_MS = 550
/** How far a mouse moves before it is a drag, and a finger after the lift. */
export const DRAG_PX = 6
/** How far a finger may wander during the hold before it counts as scrolling. */
export const SCROLL_PX = 10

const IDLE: DragState = { phase: 'idle' }
const SPENT: DragState = { phase: 'spent' }

export function step(state: DragState, event: DragEvent): Step {
  if (event.type === 'over') return { state: IDLE }
  if (event.type === 'down') {
    const { kind, touch, x, y } = event
    if (kind === 'handle') return { state: { phase: 'lifted', kind, x, y }, effect: 'lift' }
    return { state: { phase: 'pressing', kind, touch, x, y } }
  }

  switch (state.phase) {
    case 'idle':
    case 'spent':
      return { state }

    case 'pressing': {
      if (event.type === 'held') {
        if (state.kind === 'hold') return { state: SPENT, effect: 'edit' }
        return { state: { phase: 'lifted', kind: state.kind, x: state.x, y: state.y }, effect: 'lift' }
      }
      if (event.type !== 'move') return { state: IDLE }
      const moved = Math.hypot(event.x - state.x, event.y - state.y)
      if (state.touch) return { state: moved > SCROLL_PX ? IDLE : state }
      if (moved <= DRAG_PX) return { state }
      // Nothing to drag here, but someone who tried shouldn't have the link open when they let go.
      return state.kind === 'tile' ? { state: { phase: 'dragging' }, effect: 'lift' } : { state: SPENT }
    }

    case 'lifted':
      if (event.type === 'move') {
        const moved = Math.hypot(event.x - state.x, event.y - state.y)
        return { state: moved > DRAG_PX ? { phase: 'dragging' } : state }
      }
      if (event.type === 'up') return { state: SPENT, effect: state.kind === 'tile' ? 'edit' : 'putBack' }
      return event.type === 'cancel' ? { state: SPENT, effect: 'putBack' } : { state }

    case 'dragging':
      if (event.type === 'up') return { state: SPENT, effect: 'drop' }
      return event.type === 'cancel' ? { state: SPENT, effect: 'putBack' } : { state }
  }
}
