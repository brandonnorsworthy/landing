import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseTarget, type Box, type Zone } from './dropTarget.ts'

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

// A phone: one column. Group 1 has tiles 11, 12, 13; group 2 is empty.
const phone: Zone[] = [
  {
    key: '1',
    box: box(18, 100, 354, 200),
    tiles: [
      { id: 11, box: box(18, 130, 354, 50) },
      { id: 12, box: box(18, 188, 354, 50) },
      { id: 13, box: box(18, 246, 354, 50) },
    ],
  },
  { key: '2', box: box(18, 324, 354, 80), tiles: [] },
]

// A desktop: three columns, tiles 1 to 5, so the second row has a free cell.
const desk: Zone[] = [
  {
    key: 'a',
    box: box(0, 0, 924, 290),
    tiles: [1, 2, 3, 4, 5].map((id, i) => ({
      id,
      box: box((i % 3) * 312, 40 + Math.floor(i / 3) * 124, 300, 112),
    })),
  },
]
const before = (zones: Zone[], x: number, y: number, id: number) => chooseTarget(zones, x, y, id)?.beforeId

void test('in one column only the height matters, wherever along the tile the finger is', () => {
  for (const x of [20, 195, 370]) {
    assert.equal(before(phone, x, 200, 11), 12)
    assert.equal(before(phone, x, 225, 11), 13)
    assert.equal(before(phone, x, 290, 11), null)
    assert.equal(before(phone, x, 105, 13), 11)
  }
})

void test('in a grid the row and the side of the tile decide', () => {
  assert.equal(before(desk, 400, 100, 5), 2)
  assert.equal(before(desk, 560, 100, 5), 3)
  assert.equal(before(desk, 900, 100, 5), 4, 'past the last tile of a row: before the first of the next')
  assert.equal(before(desk, 10, 158, 5), 4, 'in the gap between rows')
  assert.equal(before(desk, 900, 220, 1), null, 'the free cell at the end')
  assert.equal(before(desk, 400, 10, 5), 1, 'on the heading')
})

void test('the dragged tile is never its own neighbour', () => {
  assert.equal(before(phone, 100, 140, 11), 12)
  assert.equal(before(desk, 320, 100, 2), 3)
})

void test('an empty group is a target, heading included', () => {
  assert.deepEqual(chooseTarget(phone, 100, 330, 11), { zone: '2', beforeId: null })
})

void test('between groups the nearest wins, and far away there is none', () => {
  assert.equal(chooseTarget(phone, 100, 306, 11)?.zone, '1')
  assert.equal(chooseTarget(phone, 100, 320, 11)?.zone, '2')
  assert.equal(chooseTarget(phone, 100, 440, 11)?.zone, '2')
  assert.equal(chooseTarget(phone, 100, 445, 11), null)
  assert.equal(chooseTarget(phone, 100, 20, 11), null)
  assert.equal(chooseTarget([], 0, 0, 11), null)
})
