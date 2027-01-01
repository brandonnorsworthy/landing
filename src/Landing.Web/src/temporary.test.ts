import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bookmark, Group } from './api.ts'
import { indexFor, placeOf, relocate } from './drag/reorder.ts'
import {
  TEMPORARY,
  destinations,
  matchesTemporary,
  resolveDrop,
  splitBoard,
  temporaryBefore,
} from './temporary.ts'

const bookmark = (id: number, groupId: number, isTemporary: boolean): Bookmark => ({
  id,
  groupId,
  name: `b${id}`,
  url: `http://host/${id}`,
  iconKind: 'initials',
  iconColor: 'moss',
  iconUrl: null,
  isFavorite: false,
  isTemporary,
  isPrivate: false,
  sortOrder: 0,
  status: 'unknown',
  statusDetail: null,
  responseMs: null,
  lastCheckedAt: null,
  statusSince: null,
})

/** Negative ids are temporary: group(1, [5, -6]) holds 5 and temporary 6. */
const group = (id: number, ids: number[]): Group => ({
  id,
  name: `g${id}`,
  kind: 'normal',
  color: 'moss',
  borderStyle: 'none',
  background: 'none',
  sortOrder: 0,
  bookmarks: ids.map((n) => bookmark(Math.abs(n), id, n < 0)),
})
const ids = (list: Bookmark[]) => list.map((b) => b.id)

void test('split: groups keep their order, temporary ones come newest first, the board is untouched', () => {
  const board = [group(1, [-12, 3, -4]), group(2, [-7]), group(3, [])]
  const shown = splitBoard(board)
  assert.deepEqual(
    shown.groups.map((g) => ids(g.bookmarks)),
    [[3], [], []],
  )
  assert.deepEqual(ids(shown.temporary), [12, 7, 4])
  assert.deepEqual(ids(board[0]?.bookmarks ?? []), [12, 3, 4])
})

void test('into the temporary section: same home, same place', () => {
  const board = [group(1, [10, 11, -12, 13])]
  const into = (id: number) => resolveDrop(board, id, TEMPORARY, null)
  assert.deepEqual(into(10), { groupId: 1, beforeId: 11, isTemporary: true })
  // The next stored tile, even a hidden one.
  assert.deepEqual(into(11), { groupId: 1, beforeId: 12, isTemporary: true })
  assert.deepEqual(into(13), { groupId: 1, beforeId: null, isTemporary: true })
  assert.equal(into(12), null)
})

void test('out to a group: kept there, its own home included', () => {
  const board = [group(1, [10, -11, 12]), group(2, [20])]
  assert.deepEqual(resolveDrop(board, 11, 2, 20), { groupId: 2, beforeId: 20, isTemporary: false })
  assert.deepEqual(resolveDrop(board, 11, 2, null), { groupId: 2, beforeId: null, isTemporary: false })
  // Right where it already is stored, it still stops being temporary.
  assert.deepEqual(resolveDrop(board, 11, 1, 12), { groupId: 1, beforeId: 12, isTemporary: false })
})

void test('a kept tile moves between and within groups; a drop that looks the same is nothing', () => {
  const board = [group(1, [10, -11, 12, -13]), group(2, [])]
  assert.deepEqual(resolveDrop(board, 10, 2, null), { groupId: 2, beforeId: null, isTemporary: false })
  assert.deepEqual(resolveDrop(board, 12, 1, 10), { groupId: 1, beforeId: 10, isTemporary: false })
  assert.deepEqual(resolveDrop(board, 10, 1, null), { groupId: 1, beforeId: null, isTemporary: false })
  assert.equal(resolveDrop(board, 10, 1, 10), null)
  // Only hidden tiles lie between it and the drop.
  assert.equal(resolveDrop(board, 10, 1, 12), null)
  assert.equal(resolveDrop(board, 12, 1, null), null)
  assert.equal(resolveDrop(board, 99, 1, null), null)
})

void test('with the real positions: a drop, then undo, gives the same board', () => {
  const groups = [group(1, [10, -11, 12, -13]), group(2, [20, -21])]
  const board = { groups, checker: { lastRunAt: null, intervalSeconds: 0 }, version: '' }
  const go = (id: number, to: number | typeof TEMPORARY, beforeId: number | null) => {
    const from = placeOf(board, id)
    const d = resolveDrop(groups, id, to, beforeId)
    assert.ok(from && d)
    const index = indexFor(board, id, d.groupId, d.beforeId)
    const moved = relocate(board, id, { groupId: d.groupId, index, isTemporary: d.isTemporary })
    assert.deepEqual(relocate(moved, id, from), board)
    return moved.groups.map((g) => g.bookmarks.map((b) => (b.isTemporary ? -b.id : b.id)))
  }
  assert.deepEqual(go(12, TEMPORARY, 11), [
    [10, -11, -12, -13],
    [20, -21],
  ])
  assert.deepEqual(go(11, 2, 20), [
    [10, 12, -13],
    [11, 20, -21],
  ])
  assert.deepEqual(go(10, 1, null), [
    [-11, 12, -13, 10],
    [20, -21],
  ])
})

void test('"move to" offers everywhere but here, and a temporary one its home first', () => {
  const board = [group(1, [10]), group(2, [-20]), group(3, [])]
  const offered = (gi: number) => {
    const b = board[gi]?.bookmarks[0]
    assert.ok(b)
    return destinations(board, b).map((d) => [d.to, d.label])
  }
  assert.deepEqual(offered(0), [
    [2, 'g2'],
    [3, 'g3'],
    [TEMPORARY, 'temporary'],
  ])
  assert.deepEqual(offered(1), [
    [2, 'back to g2'],
    [1, 'g1'],
    [3, 'g3'],
  ])
})

void test('the place in the section follows its order', () => {
  const { temporary } = splitBoard([group(1, [-4, -9, -6])])
  assert.equal(temporaryBefore(temporary, 7), 6)
  assert.equal(temporaryBefore(temporary, 6), 4)
  assert.equal(temporaryBefore(temporary, 20), 9)
  assert.equal(temporaryBefore(temporary, 1), null)
})

void test('search: three letters of "temporary" or more, temporary bookmarks only', () => {
  const temp = bookmark(1, 1, true)
  for (const q of ['tem', ' Temp ', 'temporary']) assert.ok(matchesTemporary(temp, q), q)
  for (const q of ['', 'te', 'rary', 'temporary!']) assert.ok(!matchesTemporary(temp, q), q)
  assert.ok(!matchesTemporary(bookmark(2, 1, false), 'temp'))
})
