// The board kept only in this browser: one versioned JSON document in localStorage. Nothing here talks to
// the server. The storage is re-read before every change, so a second tab's edits aren't written over.

import { ApiError, type BoardSource } from './api.ts'
import * as rules from './localRules.ts'

export const STORAGE_KEY = 'landing.localBoard'
/** Where unreadable data goes when the person starts over. Numbered, and never written over. */
export const BACKUP_PREFIX = 'landing.localBoard.backup-'

export interface KeyValueStore {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export type Problem = 'blocked' | 'full' | 'unreadable' | 'newer'

const MESSAGES: Record<Problem, string> = {
  blocked: 'This browser is blocking storage for this site, so nothing can be kept here.',
  full: "This browser wouldn't save it: its storage is full or blocked.",
  unreadable: "What this browser has saved can't be read, so it is left exactly as it is.",
  newer:
    'This board was saved by a newer version of this page, so it is left exactly as it is. Reload the page to get that version.',
}

export class StorageError extends ApiError {
  readonly problem: Problem

  constructor(problem: Problem) {
    super(507, MESSAGES[problem])
    this.problem = problem
  }
}

export interface LocalBoard extends BoardSource {
  /** The stored text as it is, for copying out when it can't be read. */
  savedText: () => string | null
  /** Moves unreadable data to a backup key, so a new board can start. Refuses anything else. */
  setAside: () => void
}

/** `open` returns the storage; it is a function because merely reaching for a blocked one throws. */
export function createLocalBoard(open: () => KeyValueStore, now: () => number = Date.now): LocalBoard {
  const read = (key = STORAGE_KEY): string | null => {
    try {
      return open().getItem(key)
    } catch {
      throw new StorageError('blocked')
    }
  }
  const write = (key: string, value: string) => {
    try {
      open().setItem(key, value)
    } catch {
      throw new StorageError('full')
    }
  }
  const load = (): rules.LocalDoc => {
    const text = read()
    if (text === null) return rules.emptyDoc()
    const parsed = rules.parseDoc(text)
    if (parsed.kind !== 'ok') throw new StorageError(parsed.kind)
    return parsed.doc
  }
  // Promises, so a failure reaches the page the same way a server error does.
  const run = <T>(work: () => T): Promise<T> =>
    new Promise((resolve) => {
      resolve(work())
    })
  const change = <T>(apply: (doc: rules.LocalDoc) => T): Promise<T> =>
    run(() => {
      const doc = load()
      rules.purge(doc, now())
      const result = apply(doc)
      write(STORAGE_KEY, JSON.stringify(doc))
      return result
    })
  const done = (apply: (doc: rules.LocalDoc) => void): Promise<undefined> =>
    change((doc) => {
      apply(doc)
      return undefined
    })

  return {
    board: () => run(() => rules.toBoard(load())),
    createBookmark: (input) => change((d) => ({ id: rules.createBookmark(d, input) })),
    updateBookmark: (id, input) => done((d) => rules.updateBookmark(d, id, input)),
    deleteBookmark: (id) => done((d) => rules.deleteBookmark(d, id, now())),
    restoreBookmark: (id) => done((d) => rules.restoreBookmark(d, id)),
    moveBookmark: (id, groupId, index, isTemporary) =>
      done((d) => rules.moveBookmark(d, id, groupId, index, isTemporary)),
    createGroup: (name, _kind, color) => change((d) => ({ id: rules.createGroup(d, name, color) })),
    updateGroup: (id, edit) => done((d) => rules.updateGroup(d, id, edit)),
    deleteGroup: (id) => done((d) => rules.deleteGroup(d, id)),
    reorderGroups: (ids) => done((d) => rules.reorderGroups(d, ids)),
    savedText: () => read(),
    setAside: () => {
      const text = read()
      if (text === null || rules.parseDoc(text).kind !== 'unreadable') return
      let n = 1
      while (read(BACKUP_PREFIX + String(n)) !== null) n++
      // The copy first: if it can't be written, the original stays where it is.
      write(BACKUP_PREFIX + String(n), text)
      try {
        open().removeItem(STORAGE_KEY)
      } catch {
        throw new StorageError('blocked')
      }
    },
  }
}
