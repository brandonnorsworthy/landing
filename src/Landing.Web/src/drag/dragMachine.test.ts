import assert from 'node:assert/strict'
import { test } from 'node:test'
import { step, type DragEffect, type DragEvent, type DragState, type PressKind } from './dragMachine.ts'

const down = (kind: PressKind, touch: boolean): DragEvent => ({ type: 'down', kind, touch, x: 100, y: 100 })
const move = (x: number): DragEvent => ({ type: 'move', x, y: 100 })
const held: DragEvent = { type: 'held' }
const up: DragEvent = { type: 'up' }
const cancel: DragEvent = { type: 'cancel' }

function run(...events: DragEvent[]): [DragState['phase'], ...DragEffect[]] {
  let state: DragState = { phase: 'idle' }
  const effects: DragEffect[] = []
  for (const e of events) {
    const next = step(state, e)
    state = next.state
    if (next.effect) effects.push(next.effect)
  }
  return [state.phase, ...effects]
}

void test('mouse: a small wobble stays a click, more is a drag', () => {
  assert.deepEqual(run(down('tile', false), move(106), up), ['idle'])
  assert.deepEqual(run(down('tile', false), move(107)), ['dragging', 'lift'])
  assert.deepEqual(run(down('tile', false), move(107), up), ['spent', 'lift', 'drop'])
})

void test('touch: moving before the hold ends scrolls, and a late hold changes nothing', () => {
  assert.deepEqual(run(down('tile', true), move(110)), ['pressing'])
  assert.deepEqual(run(down('tile', true), move(111), held, move(200), up), ['idle'])
  assert.deepEqual(run(down('tile', true), up), ['idle'])
})

void test('touch: hold lifts, letting go in place edits, moving drags', () => {
  assert.deepEqual(run(down('tile', true), held), ['lifted', 'lift'])
  assert.deepEqual(run(down('tile', true), held, move(104), up), ['spent', 'lift', 'edit'])
  assert.deepEqual(run(down('tile', true), held, move(120), move(101), up), ['spent', 'lift', 'drop'])
})

void test('a handle lifts at once; letting go in place does nothing', () => {
  assert.deepEqual(run(down('handle', true), up), ['spent', 'lift', 'putBack'])
  assert.deepEqual(run(down('handle', false), move(120), up), ['spent', 'lift', 'drop'])
})

void test('search results: a hold edits, nothing drags', () => {
  assert.deepEqual(run(down('hold', true), held, move(200), up), ['spent', 'edit'])
  assert.deepEqual(run(down('hold', false), move(104), up), ['idle'])
  assert.deepEqual(run(down('hold', false), move(200), up), ['spent'], 'and no click after it')
})

void test('cancelling puts the tile back, and the release after it does nothing', () => {
  assert.deepEqual(run(down('tile', true), cancel), ['idle'])
  assert.deepEqual(run(down('tile', true), held, cancel, up), ['spent', 'lift', 'putBack'])
  assert.deepEqual(run(down('tile', false), move(150), cancel, move(300), up), ['spent', 'lift', 'putBack'])
  assert.deepEqual(run(down('tile', false), move(150), cancel, up, { type: 'over' }), [
    'idle',
    'lift',
    'putBack',
  ])
})
