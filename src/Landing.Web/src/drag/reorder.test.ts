import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Board, Bookmark, Group } from '../api.ts'
import { indexFor, placeOf, relocate } from './reorder.ts'

// Only what reorder.ts reads.
const group = (id: number, ids: number[]) =>
  ({ id, bookmarks: ids.map((b) => ({ id: b, groupId: id, isTemporary: false }) as Bookmark) }) as Group
const board = { groups: [group(1, [11, 12, 13]), group(2, [21]), group(3, [])] } as unknown as Board
const ids = (b: Board) => b.groups.map((g) => g.bookmarks.map((x) => x.id))

void test('indexes count the other bookmarks of the group', () => {
  assert.equal(indexFor(board, 11, 1, 13), 1)
  assert.equal(indexFor(board, 13, 1, 11), 0)
  assert.equal(indexFor(board, 11, 1, null), 2)
  assert.equal(indexFor(board, 11, 2, 21), 0)
  assert.equal(indexFor(board, 11, 3, null), 0)
  assert.equal(indexFor(board, 11, 2, 99), 1, 'a neighbour that is gone: at the end')
})

void test('landing where it already is gives the same place', () => {
  assert.deepEqual(placeOf(board, 12), { groupId: 1, index: 1, isTemporary: false })
  assert.equal(indexFor(board, 12, 1, 13), 1)
  assert.equal(placeOf(board, 99), null)
})

void test('relocate moves within and across groups, and its inverse restores the board', () => {
  assert.deepEqual(ids(relocate(board, 11, { groupId: 1, index: 1, isTemporary: false })), [
    [12, 11, 13],
    [21],
    [],
  ])
  for (const groupId of [1, 2, 3]) {
    const moved = relocate(board, 12, { groupId, index: 0, isTemporary: true })
    assert.equal(moved.groups.find((g) => g.id === groupId)?.bookmarks[0]?.groupId, groupId)
    assert.equal(placeOf(moved, 12)?.isTemporary, true)
    assert.deepEqual(relocate(moved, 12, { groupId: 1, index: 1, isTemporary: false }), board)
  }
})

void test('an unknown bookmark or group leaves the board alone', () => {
  assert.equal(relocate(board, 99, { groupId: 1, index: 0, isTemporary: false }), board)
  assert.equal(relocate(board, 11, { groupId: 99, index: 0, isTemporary: false }), board)
})
