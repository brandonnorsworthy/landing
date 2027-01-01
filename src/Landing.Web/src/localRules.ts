// The rules of the board kept in this browser: what is valid, and what each change does. No storage here
// (that is localBoard.ts). Validation mirrors src/Landing.Api/Endpoints/Validation.cs and the limits in
// Data/LandingDb.cs, with the same field keys, so the form treats both boards alike.

import { ApiError, type Board, type BookmarkInput, type BorderStyle, type GroupEdit } from './api.ts'
import { PALETTE } from './palette.ts'

export const LIMITS = { groupName: 40, bookmarkName: 80, url: 2048 } as const
export const VERSION = 1
/** A deleted bookmark is kept this long for undo, then dropped on the next change. */
const KEEP_DELETED_MS = 24 * 60 * 60 * 1000

export interface LocalBookmark {
  id: number
  name: string
  url: string
  iconColor: string
  isFavorite: boolean
  isTemporary: boolean
  deletedAt: number | null
}

export interface LocalGroup {
  id: number
  name: string
  color: string
  borderStyle: BorderStyle
  background: string
  /** In board order, deleted ones included so undo puts them back where they were. */
  bookmarks: LocalBookmark[]
}

export interface LocalDoc {
  version: typeof VERSION
  nextId: number
  groups: LocalGroup[]
}

export const emptyDoc = (): LocalDoc => ({ version: VERSION, nextId: 1, groups: [] })

// ── fields ────────────────────────────────────────────────────────────

type Checked = { value: string; error?: undefined } | { value?: undefined; error: string }

export function checkName(raw: string | null, max: number, missing: string): Checked {
  const v = raw?.trim() ?? ''
  if (!v) return { error: missing }
  if (v.length > max) return { error: `Keep it under ${max} characters.` }
  if (/\p{Cc}/u.test(v)) return { error: "That has characters a name can't use." }
  return { value: v }
}

function parseUrl(v: string): URL | null {
  try {
    return new URL(v)
  } catch {
    return null
  }
}

/**
 * http/https with a host and no credentials, or file:///absolute/path. Nothing else gets through, so a
 * javascript: or data: address can never reach a link.
 */
export function checkUrl(raw: string): Checked {
  const v = raw.trim()
  if (!v) return { error: 'Paste the address to open.' }
  if (v.length > LIMITS.url) return { error: 'That address is too long.' }

  if (/^file:/i.test(v)) {
    // Three slashes exactly: file://host/... and file:////host/... are network shares.
    const full = /^file:\/\/\/[^/\\]/i.test(v) && !/\p{Cc}/u.test(v)
    const u = full ? parseUrl(v) : null
    if (u?.protocol !== 'file:' || u.host !== '')
      return { error: 'Local files need the full path, like file:///home/me/page.html' }
    // Kept as typed, so the tile shows spaces and accents as the file has them.
    return { value: v }
  }

  // The parser alone is too forgiving ("http:host", "http:///path"), so the start is checked too.
  const u = /^https?:\/\/[^/\\?#]/i.test(v) ? parseUrl(v) : null
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) {
    const hint = (v.includes(' ') ? v.replaceAll(' ', ':') : v).replace(/http:\/\//gi, '')
    return { error: `That doesn't look like a URL. Try http://${hint}` }
  }
  if (u.username || u.password) return { error: 'Leave usernames and passwords out of the address.' }
  if (u.href.length > LIMITS.url) return { error: 'That address is too long.' }
  return { value: u.href }
}

const BORDERS: readonly string[] = ['none', 'solid', 'dashed', 'dotted']
const isColor = (v: unknown): v is string =>
  typeof v === 'string' && (PALETTE as readonly string[]).includes(v)
const isBorder = (v: unknown): v is BorderStyle => typeof v === 'string' && BORDERS.includes(v)
const isBackground = (v: unknown): v is string => v === 'none' || isColor(v)

const invalid = (fields: Record<string, string>) =>
  new ApiError(400, Object.values(fields)[0] ?? 'Check the fields.', fields)
const gone = (what: 'bookmark' | 'group') => new ApiError(404, `That ${what} is no longer here.`)

// ── reading stored data ───────────────────────────────────────────────

export type Parsed = { kind: 'ok'; doc: LocalDoc } | { kind: 'newer' } | { kind: 'unreadable' }

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/**
 * Reads the stored text, checking everything. One bad value makes the whole document unreadable: dropping
 * only that part would lose it for good on the next save.
 */
export function parseDoc(text: string): Parsed {
  const bad: Parsed = { kind: 'unreadable' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return bad
  }
  if (!isRecord(raw)) return bad
  if (typeof raw.version === 'number' && raw.version > VERSION) return { kind: 'newer' }
  const { version, nextId, groups } = raw
  if (version !== VERSION || !isId(nextId) || !Array.isArray(groups)) return bad

  const ids = new Set<number>()
  const names = new Set<string>()
  const claim = (id: unknown): id is number => {
    if (!isId(id) || id >= nextId || ids.has(id)) return false
    ids.add(id)
    return true
  }
  const out: LocalGroup[] = []
  for (const g of groups as unknown[]) {
    if (!isRecord(g) || !claim(g.id) || typeof g.name !== 'string') return bad
    const name = checkName(g.name, LIMITS.groupName, 'missing').value
    if (name === undefined || names.has(name)) return bad
    names.add(name)
    const { color, borderStyle, background, bookmarks } = g
    if (!isColor(color) || !isBorder(borderStyle) || !isBackground(background)) return bad
    if (!Array.isArray(bookmarks)) return bad
    const list: LocalBookmark[] = []
    for (const b of bookmarks as unknown[]) {
      if (!isRecord(b) || !claim(b.id) || typeof b.name !== 'string' || typeof b.url !== 'string') return bad
      const title = checkName(b.name, LIMITS.bookmarkName, 'missing').value
      const url = checkUrl(b.url).value
      const { iconColor, isFavorite, isTemporary, deletedAt } = b
      if (title === undefined || url === undefined || !isColor(iconColor)) return bad
      if (typeof isFavorite !== 'boolean' || typeof isTemporary !== 'boolean') return bad
      if (deletedAt !== null && typeof deletedAt !== 'number') return bad
      list.push({ id: b.id, name: title, url, iconColor, isFavorite, isTemporary, deletedAt })
    }
    out.push({ id: g.id, name, color, borderStyle, background, bookmarks: list })
  }
  return { kind: 'ok', doc: { version: VERSION, nextId, groups: out } }
}

/** The document as the page draws it. Nothing here is status-checked, private, external or has a favicon. */
export function toBoard(doc: LocalDoc): Board {
  return {
    version: '',
    checker: { lastRunAt: null, intervalSeconds: 0 },
    groups: doc.groups.map((g, gi) => ({
      id: g.id,
      name: g.name,
      kind: 'normal',
      color: g.color,
      borderStyle: g.borderStyle,
      background: g.background,
      sortOrder: gi,
      bookmarks: g.bookmarks
        .filter((b) => b.deletedAt === null)
        .map((b, i) => ({
          id: b.id,
          groupId: g.id,
          name: b.name,
          url: b.url,
          iconKind: 'initials',
          iconColor: b.iconColor,
          iconUrl: null,
          isFavorite: b.isFavorite,
          isTemporary: b.isTemporary,
          isPrivate: false,
          sortOrder: i,
          status: 'unknown',
          statusDetail: null,
          responseMs: null,
          lastCheckedAt: null,
          statusSince: null,
        })),
    })),
  }
}

// ── changes ───────────────────────────────────────────────────────────
// Each one edits the document it is given, or throws without the caller saving anything.

export function purge(doc: LocalDoc, now: number): void {
  for (const g of doc.groups) {
    g.bookmarks = g.bookmarks.filter((b) => b.deletedAt === null || now - b.deletedAt < KEEP_DELETED_MS)
  }
}

function find(doc: LocalDoc, id: number, deleted = false) {
  for (const group of doc.groups) {
    const bookmark = group.bookmarks.find((b) => b.id === id && (b.deletedAt !== null) === deleted)
    if (bookmark) return { group, bookmark }
  }
  throw gone('bookmark')
}

function findGroup(doc: LocalDoc, id: number): LocalGroup {
  const group = doc.groups.find((g) => g.id === id)
  if (!group) throw gone('group')
  return group
}

function addGroup(doc: LocalDoc, name: string, color: string): LocalGroup {
  const group: LocalGroup = {
    id: doc.nextId++,
    name,
    color,
    borderStyle: 'none',
    background: 'none',
    bookmarks: [],
  }
  doc.groups.push(group)
  return group
}

function checkBookmark(doc: LocalDoc, input: BookmarkInput) {
  const fields: Record<string, string> = {}
  const url = checkUrl(input.url)
  const name = checkName(input.name, LIMITS.bookmarkName, 'Give it a name.')
  if (url.error !== undefined) fields.url = url.error
  if (name.error !== undefined) fields.name = name.error
  if (!isColor(input.iconColor)) fields.iconColor = 'Pick one of the colors.'

  let group: LocalGroup | undefined
  let newName: string | undefined
  if (input.groupId !== null) {
    group = doc.groups.find((g) => g.id === input.groupId)
    if (!group) fields.groupId = 'That group no longer exists.'
  } else {
    const checked = checkName(input.newGroupName, LIMITS.groupName, 'Pick a group.')
    if (checked.error !== undefined) fields.groupId = checked.error
    else {
      newName = checked.value
      group = doc.groups.find((g) => g.name === newName)
    }
  }

  if (url.value === undefined || name.value === undefined || Object.keys(fields).length > 0)
    throw invalid(fields)
  return {
    values: {
      name: name.value,
      url: url.value,
      iconColor: input.iconColor,
      isFavorite: input.isFavorite,
      isTemporary: input.isTemporary,
    },
    // Only after everything passed, so a refused bookmark never leaves a new group behind.
    group: group ?? addGroup(doc, newName ?? '', input.iconColor),
  }
}

export function createBookmark(doc: LocalDoc, input: BookmarkInput): number {
  const { values, group } = checkBookmark(doc, input)
  const id = doc.nextId++
  group.bookmarks.push({ id, ...values, deletedAt: null })
  return id
}

export function updateBookmark(doc: LocalDoc, id: number, input: BookmarkInput): void {
  const from = find(doc, id)
  const { values, group } = checkBookmark(doc, input)
  Object.assign(from.bookmark, values)
  if (group !== from.group) {
    from.group.bookmarks = from.group.bookmarks.filter((b) => b !== from.bookmark)
    group.bookmarks.push(from.bookmark)
  }
}

export function deleteBookmark(doc: LocalDoc, id: number, now: number): void {
  find(doc, id).bookmark.deletedAt = now
}

export function restoreBookmark(doc: LocalDoc, id: number): void {
  find(doc, id, true).bookmark.deletedAt = null
}

/** Reorder within a group or move to another: lands at `index` among the target group's bookmarks. */
export function moveBookmark(
  doc: LocalDoc,
  id: number,
  groupId: number,
  index: number,
  isTemporary?: boolean,
): void {
  const { group, bookmark } = find(doc, id)
  const target = doc.groups.find((g) => g.id === groupId)
  if (!target) throw invalid({ groupId: 'That group no longer exists.' })
  group.bookmarks = group.bookmarks.filter((b) => b !== bookmark)
  const shown = target.bookmarks.filter((b) => b.deletedAt === null)
  const before = shown[Math.max(0, index)]
  target.bookmarks.splice(before ? target.bookmarks.indexOf(before) : target.bookmarks.length, 0, bookmark)
  bookmark.isTemporary = isTemporary ?? bookmark.isTemporary
}

function checkGroupName(doc: LocalDoc, raw: string, except: number | null): Checked {
  const name = checkName(raw, LIMITS.groupName, 'Give the group a name.')
  if (name.value !== undefined && doc.groups.some((g) => g.name === name.value && g.id !== except))
    return { error: "There's already a group with that name." }
  return name
}

export function createGroup(doc: LocalDoc, rawName: string, color: string): number {
  const name = checkGroupName(doc, rawName, null)
  const fields: Record<string, string> = {}
  if (name.error !== undefined) fields.name = name.error
  if (!isColor(color)) fields.color = 'Pick one of the colors.'
  if (name.value === undefined || !isColor(color)) throw invalid(fields)
  return addGroup(doc, name.value, color).id
}

export function updateGroup(doc: LocalDoc, id: number, edit: GroupEdit): void {
  const group = findGroup(doc, id)
  const name = checkGroupName(doc, edit.name, id)
  const { color, borderStyle, background } = edit
  const fields: Record<string, string> = {}
  if (name.error !== undefined) fields.name = name.error
  if (!isColor(color)) fields.color = 'Pick one of the colors.'
  if (!isBorder(borderStyle)) fields.borderStyle = 'Pick one of the border styles.'
  if (!isBackground(background)) fields.background = 'Pick one of the backgrounds.'
  if (name.value === undefined || Object.keys(fields).length > 0) throw invalid(fields)
  Object.assign(group, { name: name.value, color, borderStyle, background })
}

export function deleteGroup(doc: LocalDoc, id: number): void {
  const group = findGroup(doc, id)
  if (group.bookmarks.some((b) => b.deletedAt === null))
    throw new ApiError(409, 'Move or delete its bookmarks first.')
  doc.groups = doc.groups.filter((g) => g !== group)
}

export function reorderGroups(doc: LocalDoc, ids: number[]): void {
  const next = ids.map((id) => doc.groups.find((g) => g.id === id)).filter((g) => g !== undefined)
  if (ids.length !== doc.groups.length || new Set(ids).size !== ids.length || next.length !== ids.length)
    throw new ApiError(400, 'The groups changed in the meantime. Try again.')
  doc.groups = next
}

// ── duplicates ────────────────────────────────────────────────────────

function compareKey(url: string): string | null {
  const u = parseUrl(url)
  if (!u) return null
  return `${u.protocol}//${u.hostname}:${u.port}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase()
}

/** Bookmarks already pointing at this address, worked out here: the address never leaves the browser. */
export function findDuplicates(board: Pick<Board, 'groups'>, url: string, exceptId: number | null) {
  const clean = checkUrl(url).value
  const key = clean === undefined ? null : compareKey(clean)
  if (key === null) return []
  return board.groups.flatMap((g) =>
    g.bookmarks
      .filter((b) => b.id !== exceptId && compareKey(b.url) === key)
      .map((b) => ({ id: b.id, name: b.name, groupName: g.name })),
  )
}
