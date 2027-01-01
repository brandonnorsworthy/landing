import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, type BookmarkInput } from './api.ts'
import {
  BACKUP_PREFIX,
  STORAGE_KEY,
  StorageError,
  createLocalBoard,
  type KeyValueStore,
} from './localBoard.ts'
import { checkUrl, findDuplicates } from './localRules.ts'

function memory() {
  const data = new Map<string, string>()
  const store: KeyValueStore = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  }
  return { data, store }
}

function setup() {
  const { data, store } = memory()
  const clock = { now: 1_000_000 }
  return {
    data,
    store,
    clock,
    board: createLocalBoard(
      () => store,
      () => clock.now,
    ),
  }
}

const input = (over: Partial<BookmarkInput> = {}): BookmarkInput => ({
  name: 'Router',
  url: 'http://192.168.0.1',
  groupId: null,
  newGroupName: 'home',
  iconKind: 'favicon',
  iconColor: 'moss',
  isFavorite: false,
  isTemporary: false,
  isPrivate: true,
  ...over,
})

const fields = (expected: Record<string, RegExp>) => (e: unknown) => {
  assert.ok(e instanceof ApiError)
  assert.deepEqual(Object.keys(e.fields).sort(), Object.keys(expected).sort())
  for (const [k, re] of Object.entries(expected)) assert.match(e.fields[k] ?? '', re)
  return true
}
const problem = (kind: string) => (e: unknown) => e instanceof StorageError && e.problem === kind

const names = async (board: ReturnType<typeof setup>['board']) =>
  (await board.board()).groups.map((g) => [g.name, g.bookmarks.map((b) => b.name)])

void test('addresses: only web links and full local paths', () => {
  for (const ok of [
    'http://host',
    'https://example.com/a?b=1',
    'HTTP://192.168.0.1:3080',
    'file:///home/me/My page.html',
  ])
    assert.ok(checkUrl(ok).value, ok)
  for (const bad of [
    '',
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    'ftp://host/x',
    '192.168.0.1:3080',
    '/home/me/page.html',
    'http:host',
    'http://',
    'http:///path',
    'http://user:pw@host/',
    'file:',
    'file:///',
    'file://host/share',
    'file:////host/share',
    'file:///\\host\\share',
    'file:/home/me/x',
    `http://host/${'a'.repeat(2048)}`,
  ])
    assert.equal(checkUrl(bad).value, undefined, JSON.stringify(bad))
})

void test('create: a new group, ids, and what this board never keeps', async () => {
  const { board, data } = setup()
  const { id } = await board.createBookmark(input())
  const again = await board.createBookmark(input({ name: ' Two ', url: 'file:///tmp/a b.html' }))
  assert.notEqual(id, again.id)
  const [group] = (await board.board()).groups
  assert.equal(group?.color, 'moss')
  assert.equal(group.kind, 'normal')
  assert.deepEqual(
    group.bookmarks.map((b) => [b.name, b.url, b.iconKind, b.iconUrl, b.isPrivate, b.status]),
    [
      ['Router', 'http://192.168.0.1/', 'initials', null, false, 'unknown'],
      ['Two', 'file:///tmp/a b.html', 'initials', null, false, 'unknown'],
    ],
  )
  assert.match(data.get(STORAGE_KEY) ?? '', /"version":1/)
})

void test('validation uses the server field names, and saves nothing', async () => {
  const { board, data } = setup()
  await assert.rejects(
    board.createBookmark(input({ name: ' ', url: 'javascript:alert(1)', iconColor: 'red' })),
    fields({ url: /URL/, name: /Give it a name/, iconColor: /colors/ }),
  )
  await assert.rejects(board.createBookmark(input({ name: 'a'.repeat(81) })), fields({ name: /under 80/ }))
  await assert.rejects(board.createBookmark(input({ name: 'a\u0007b' })), fields({ name: /characters/ }))
  await assert.rejects(
    board.createBookmark(input({ newGroupName: ' ' })),
    fields({ groupId: /Pick a group/ }),
  )
  await assert.rejects(
    board.createBookmark(input({ newGroupName: 'g'.repeat(41) })),
    fields({ groupId: /under 40/ }),
  )
  await assert.rejects(board.createBookmark(input({ groupId: 99 })), fields({ groupId: /no longer/ }))
  assert.equal(data.size, 0)
})

void test('edit, move, reorder, delete and undo', async () => {
  const { board } = setup()
  const a = (await board.createBookmark(input({ name: 'a' }))).id
  const b = (await board.createBookmark(input({ name: 'b' }))).id
  const c = (await board.createBookmark(input({ name: 'c' }))).id
  const work = (await board.createGroup('work', 'external', 'sky')).id
  const home = (await board.board()).groups[0]?.id ?? 0

  await board.moveBookmark(c, home, 0)
  assert.deepEqual(await names(board), [
    ['home', ['c', 'a', 'b']],
    ['work', []],
  ])
  await board.deleteBookmark(a)
  await board.moveBookmark(b, home, 0)
  await board.restoreBookmark(a)
  assert.deepEqual((await names(board))[0], ['home', ['b', 'c', 'a']])

  await board.updateBookmark(a, input({ name: 'A', groupId: work, newGroupName: null }))
  await board.reorderGroups([work, home])
  assert.deepEqual(await names(board), [
    ['work', ['A']],
    ['home', ['b', 'c']],
  ])
  await assert.rejects(board.reorderGroups([work]), ApiError)
  await assert.rejects(board.moveBookmark(a, 99, 0), fields({ groupId: /no longer/ }))
})

void test('a move can set or clear temporary, and keeps it when left out', async () => {
  const { board } = setup()
  const a = (await board.createBookmark(input({ name: 'a' }))).id
  const b = (await board.createBookmark(input({ name: 'b' }))).id
  const work = (await board.createGroup('work', 'normal', 'sky')).id
  const home = (await board.board()).groups[0]?.id ?? 0
  const flags = async () =>
    (await board.board()).groups.map((g) => g.bookmarks.map((x) => [x.name, x.isTemporary]))
  const marked = [
    [
      ['a', true],
      ['b', false],
    ],
    [],
  ]

  await board.moveBookmark(a, home, 0, true)
  assert.deepEqual(await flags(), marked)
  await board.moveBookmark(a, home, 1)
  await board.moveBookmark(b, home, 1)
  assert.deepEqual(await flags(), marked)
  await assert.rejects(board.moveBookmark(a, 99, 0, false), fields({ groupId: /no longer/ }))
  assert.deepEqual(await flags(), marked)
  await board.moveBookmark(a, work, 0, false)
  assert.deepEqual(await flags(), [[['b', false]], [['a', false]]])
})

void test('groups: unique names, known looks, delete only when empty', async () => {
  const { board } = setup()
  const { id } = await board.createBookmark(input())
  const home = (await board.board()).groups[0]?.id ?? 0
  const look = { name: 'den', color: 'teal', borderStyle: 'dashed', background: 'rose' } as const

  await assert.rejects(board.createGroup('home', 'normal', 'terra'), fields({ name: /already/ }))
  const other = (await board.createGroup('other', 'normal', 'terra')).id
  await assert.rejects(board.updateGroup(other, { ...look, name: 'home' }), fields({ name: /already/ }))
  await assert.rejects(
    board.updateGroup(home, {
      ...look,
      color: 'red',
      borderStyle: 'wavy' as 'solid',
      background: 'url(x)',
    }),
    fields({ color: /colors/, borderStyle: /border/, background: /background/ }),
  )
  await board.updateGroup(home, look)
  assert.equal((await board.board()).groups[0]?.borderStyle, 'dashed')

  await assert.rejects(board.deleteGroup(home), /Move or delete/)
  await board.deleteBookmark(id)
  await board.deleteGroup(home)
  assert.deepEqual(await names(board), [['other', []]])
  await assert.rejects(board.restoreBookmark(id), /no longer/)
})

void test('a deleted bookmark is dropped from storage after a day', async () => {
  const { board, data, clock } = setup()
  const { id } = await board.createBookmark(input({ name: 'secret' }))
  await board.deleteBookmark(id)
  clock.now += 25 * 60 * 60 * 1000
  await board.createGroup('later', 'normal', 'terra')
  assert.doesNotMatch(data.get(STORAGE_KEY) ?? '', /secret/)
})

const doc = (url: string, version = 1) =>
  JSON.stringify({
    version,
    nextId: 3,
    groups: [
      {
        id: 1,
        name: 'g',
        color: 'moss',
        borderStyle: 'none',
        background: 'none',
        bookmarks: [
          {
            id: 2,
            name: 'x',
            url,
            iconColor: 'moss',
            isFavorite: false,
            isTemporary: false,
            deletedAt: null,
          },
        ],
      },
    ],
  })

void test('unreadable data is refused and left exactly as it was', async () => {
  for (const text of [
    'not json{',
    '[]',
    '{"version":0}',
    doc('javascript:alert(1)'),
    doc('data:text/html,x'),
    doc('http://ok').replace('"nextId":3', '"nextId":2'),
  ]) {
    const { board, data } = setup()
    data.set(STORAGE_KEY, text)
    await assert.rejects(board.board(), problem('unreadable'), text)
    await assert.rejects(board.createBookmark(input()), problem('unreadable'))
    assert.equal(data.get(STORAGE_KEY), text)
  }
})

void test('setting unreadable data aside keeps it, without writing over an earlier copy', async () => {
  const { board, data } = setup()
  data.set(`${BACKUP_PREFIX}1`, 'older')
  data.set(STORAGE_KEY, 'broken')
  board.setAside()
  assert.equal(data.get(`${BACKUP_PREFIX}1`), 'older')
  assert.equal(data.get(`${BACKUP_PREFIX}2`), 'broken')
  assert.deepEqual((await board.board()).groups, [])
})

void test('data from a newer version is never touched', async () => {
  const { board, data } = setup()
  const text = doc('http://ok', 2)
  data.set(STORAGE_KEY, text)
  await assert.rejects(board.board(), problem('newer'))
  await assert.rejects(board.createGroup('g2', 'normal', 'terra'), problem('newer'))
  board.setAside()
  assert.equal(data.get(STORAGE_KEY), text)
  assert.equal(data.size, 1)
})

void test('full and blocked storage say so', async () => {
  const { store, data } = memory()
  const full = createLocalBoard(() => ({
    ...store,
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }))
  await assert.rejects(full.createBookmark(input()), problem('full'))
  data.set(STORAGE_KEY, 'broken')
  assert.throws(() => full.setAside(), problem('full'))
  assert.equal(data.get(STORAGE_KEY), 'broken')

  const blocked = createLocalBoard(() => {
    throw new Error('SecurityError')
  })
  await assert.rejects(blocked.board(), problem('blocked'))
})

void test('two tabs: each change starts from what is stored now', async () => {
  const { store } = setup()
  const one = createLocalBoard(() => store)
  const two = createLocalBoard(() => store)
  await one.createBookmark(input({ name: 'from one' }))
  const seen = await one.board()
  await two.createBookmark(input({ name: 'from two' }))
  await one.createBookmark(input({ name: 'one again' }))
  assert.equal(seen.groups[0]?.bookmarks.length, 1)
  assert.deepEqual(await names(two), [['home', ['from one', 'from two', 'one again']]])
  const ids = (await one.board()).groups[0]?.bookmarks.map((b) => b.id) ?? []
  assert.equal(new Set(ids).size, 3)
})

void test('duplicates are worked out from the board itself', async () => {
  const { board } = setup()
  await board.createBookmark(input({ url: 'http://Host.lan/app/' }))
  const now = await board.board()
  const id = now.groups[0]?.bookmarks[0]?.id ?? 0
  assert.equal(findDuplicates(now, 'HTTP://host.lan:80/app', null)[0]?.groupName, 'home')
  assert.equal(findDuplicates(now, 'http://host.lan/app', id).length, 0)
  assert.equal(findDuplicates(now, 'https://host.lan/app', null).length, 0)
  assert.equal(findDuplicates(now, 'nonsense', null).length, 0)
})
