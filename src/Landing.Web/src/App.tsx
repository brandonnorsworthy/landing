import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api, type Board, type BoardSource, type Bookmark, type Group } from './api'
import { Arrange } from './components/Arrange'
import { BoardSwitch, type BoardMode } from './components/BoardSwitch'
import { BookmarkForm } from './components/BookmarkForm'
import { Changelog } from './components/Changelog'
import { Groups, Results } from './components/Groups'
import { LockScreen } from './components/LockScreen'
import { Settings } from './components/Settings'
import { EmptyBoard, LoadError, LocalBoardError, NoResults, Skeleton } from './components/States'
import { FavCard } from './components/Tile'
import type { DropTarget } from './drag/dropTarget'
import { indexFor, placeOf, relocate, type Place } from './drag/reorder'
import { STORAGE_KEY, StorageError, createLocalBoard } from './localBoard'
import {
  TEMPORARY,
  destinations,
  matchesTemporary,
  resolveDrop,
  splitBoard,
  type Destination,
} from './temporary'
import { copyText, greeting, useNow, useStored } from './util'

const IDLE_MS = 2 * 60 * 1000
const REFRESH_MS = 30 * 1000
const RETRY_MS = 15 * 1000
const SKELETON_DELAY_MS = 300

const localBoard = createLocalBoard(() => window.localStorage)

type Tab = 'dashboard' | 'settings'
interface Seed {
  name?: string
  groupId?: number
  isTemporary?: boolean
}
type FormState = { editing: Bookmark | null; seed?: Seed } | null
interface Toast {
  text: string
  undo?: () => void
}
interface Menu {
  b: Bookmark
  x: number
  y: number
  moveOpen: boolean
}

export function App() {
  const [stored, setStored] = useStored<string>('landing.board', 'shared')
  const mode: BoardMode = stored === 'browser' ? 'browser' : 'shared'
  const switched = useRef(false)
  const pick = (next: BoardMode) => {
    switched.current = true
    setStored(next)
  }
  const takeFocus = useCallback(() => {
    const was = switched.current
    switched.current = false
    return was
  }, [])
  // Keyed by board: switching starts clean, so no form, menu, undo, search, arrange or late reply of one
  // board can reach the other.
  return <BoardView key={mode} mode={mode} onPick={pick} takeFocus={takeFocus} />
}

interface ViewProps {
  mode: BoardMode
  onPick: (mode: BoardMode) => void
  takeFocus: () => boolean
}

function BoardView({ mode, onPick, takeFocus }: ViewProps) {
  const local = mode === 'browser'
  const source: BoardSource = local ? localBoard : api
  const [localError, setLocalError] = useState<StorageError | null>(null)
  const [board, setBoard] = useState<Board | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [lastTried, setLastTried] = useState(() => Date.now())
  const [showSkeleton, setShowSkeleton] = useState(false)
  const [tab, setTab] = useState<Tab>('dashboard')
  const [query, setQuery] = useState('')
  const [arranging, setArranging] = useState(false)
  const [form, setForm] = useState<FormState>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [locked, setLocked] = useState(false)
  // The button that opened the changelog; null while it is closed.
  const [changelogFrom, setChangelogFrom] = useState<HTMLButtonElement | null>(null)
  const [compact, setCompact] = useStored<boolean>('landing.compact', false)
  const [autoRefresh, setAutoRefresh] = useStored<boolean>('landing.autoRefresh', true)
  const now = useNow(5000)
  const toastTimer = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  // Saving moves, and refreshes that arrive at a bad time.
  const shown = useRef<Board | null>(null)
  const sync = useRef({
    /** Moves made so far, and how many of them aren't saved yet. */
    moves: 0,
    saving: 0,
    queue: Promise.resolve(),
    /** The board with only the saved moves, to go back to if one fails. */
    settled: null as Board | null,
    failed: false,
    /** While a tile is lifted, a refresh waits here so nothing shifts under it. */
    dragging: false,
    held: null as (() => void) | null,
  })
  useLayoutEffect(() => {
    shown.current = board
  })

  const load = useCallback(async () => {
    const at = sync.current.moves
    let apply: () => void
    try {
      const b = await source.board()
      apply = () => {
        setBoard(b)
        setLoadFailed(false)
        setLocalError(null)
      }
    } catch (e) {
      apply = () => {
        setLoadFailed(true)
        if (e instanceof StorageError) {
          // No "last copy" here: editing what can't be read back would be refused anyway.
          setBoard(null)
          setLocalError(e)
        }
      }
    }
    setLastTried(Date.now())
    // Older than a move, or mid-save: it would flick the tile back. Every move ends in a load of its own.
    if (at !== sync.current.moves || sync.current.saving > 0) return
    if (sync.current.dragging) sync.current.held = apply
    else apply()
  }, [source])

  // First load, with skeletons only if it is slow enough to notice.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setShowSkeleton(true)
    }, SKELETON_DELAY_MS)
    void load().finally(() => {
      window.clearTimeout(t)
    })
    return () => {
      window.clearTimeout(t)
    }
  }, [load])

  // The browser board changes only here or in another tab, so it listens instead of polling.
  useEffect(() => {
    if (!local) return
    const changed = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY || e.key === null) void load()
    }
    window.addEventListener('storage', changed)
    return () => {
      window.removeEventListener('storage', changed)
    }
  }, [local, load])

  // Auto-refresh (setting), and retry while the board can't load.
  useEffect(() => {
    if (local) return
    const every = loadFailed ? RETRY_MS : autoRefresh ? REFRESH_MS : 0
    if (!every) return
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, every)
    return () => {
      window.clearInterval(t)
    }
  }, [local, autoRefresh, loadFailed, load])

  // Cosmetic idle screen after 2 minutes without input. Not security.
  useEffect(() => {
    let t = window.setTimeout(() => {
      setLocked(true)
    }, IDLE_MS)
    const reset = () => {
      window.clearTimeout(t)
      t = window.setTimeout(() => {
        setLocked(true)
      }, IDLE_MS)
    }
    const events = ['pointerdown', 'keydown', 'scroll', 'pointermove'] as const
    events.forEach((e) => {
      window.addEventListener(e, reset, { passive: true })
    })
    return () => {
      window.clearTimeout(t)
      events.forEach((e) => {
        window.removeEventListener(e, reset)
      })
    }
  }, [])

  // While a modal or menu is open, the lock screen waits.
  const blocked = dragging || form !== null || menu !== null || arranging || changelogFrom !== null
  const showLock = locked && !blocked

  const say = useCallback((text: string, undo?: () => void) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    setToast({ text, undo })
    toastTimer.current = window.setTimeout(() => {
      setToast(null)
    }, 6000)
  }, [])

  // Browsers block file:/// links from a website, so a local-file tile copies its address instead.
  const copyLocal = useCallback(
    (b: Bookmark) => {
      void copyText(b.url).then((ok) => {
        say(
          ok ? `copied ${b.name}: paste it in the address bar` : `couldn't copy it; the address is ${b.url}`,
        )
      })
    },
    [say],
  )

  const fail = useCallback(
    (e: unknown) => {
      say(
        e instanceof StorageError
          ? `${e.message} Nothing changed.`
          : e instanceof ApiError && e.status === 0
            ? "couldn't reach the site; nothing changed"
            : `that didn't work: ${e instanceof Error ? e.message : 'unknown error'}`,
      )
      void load()
    },
    [say, load],
  )

  const groups = useMemo(() => board?.groups ?? [], [board])
  // What the board draws. Anything that works out a position needs `groups`, the whole board.
  const split = useMemo(() => splitBoard(groups), [groups])
  const groupOf = useCallback((b: Bookmark) => groups.find((g) => g.id === b.groupId), [groups])

  const checker = board?.checker
  const lastRun = checker?.lastRunAt ?? null
  const pausedSince =
    checker && lastRun && now - Date.parse(lastRun) > checker.intervalSeconds * 3 * 1000 + 30_000
      ? lastRun
      : null
  const paused = pausedSince !== null

  const all = groups.flatMap((g) => g.bookmarks)
  const favorites = all.filter((b) => b.isFavorite)
  const q = query.trim().toLowerCase()
  const results = q
    ? all.filter((b) => {
        const g = groupOf(b)
        return (
          b.name.toLowerCase().includes(q) ||
          b.url.toLowerCase().includes(q) ||
          (g?.name.toLowerCase().includes(q) ?? false) ||
          matchesTemporary(b, q)
        )
      })
    : []

  // ── actions ─────────────────────────────────────────────────────────

  const move = useCallback(
    (id: number, place: Place) => {
      const s = sync.current
      if (s.saving === 0) s.settled = shown.current
      s.moves++
      s.saving++
      s.held = null
      // Optimistic: reorder on screen, then confirm with the board's source, one move at a time.
      setBoard((b) => b && relocate(b, id, place))
      s.queue = s.queue
        .then(() => source.moveBookmark(id, place.groupId, place.index, place.isTemporary))
        .then(
          () => {
            s.settled = s.settled && relocate(s.settled, id, place)
            return null
          },
          (e: unknown) => {
            s.failed = true
            return { error: e }
          },
        )
        .then((failure) => {
          s.saving--
          // Put it back here as well as reloading: with the site unreachable, the reload fails too.
          if (s.saving === 0 && s.failed) {
            s.failed = false
            setBoard(s.settled)
          }
          if (failure) fail(failure.error)
          else void load()
        })
    },
    [source, load, fail],
  )

  /** Moves it if that changes anything, and says where it was and is. */
  const moveTo = (id: number, to: Destination, beforeId: number | null) => {
    const from = board && placeOf(board, id)
    const drop = resolveDrop(groups, id, to, beforeId)
    if (!from || !drop || !groups.some((g) => g.id === drop.groupId)) return null
    const index = indexFor(board, id, drop.groupId, drop.beforeId)
    const place: Place = { groupId: drop.groupId, index, isTemporary: drop.isTemporary }
    move(id, place)
    return { from, place }
  }

  const moveWithUndo = (b: Bookmark, to: Destination, beforeId: number | null) => {
    const moved = moveTo(b.id, to, beforeId)
    if (!moved) return
    const { from, place } = moved
    const same = from.groupId === place.groupId && from.isTemporary === place.isTemporary
    const where = place.isTemporary ? TEMPORARY : groups.find((g) => g.id === place.groupId)?.name
    say(same ? `${b.name} moved` : `${b.name} moved to ${where ?? 'its group'}`, () => {
      move(b.id, from)
    })
  }

  const drop = (id: number, target: DropTarget) => {
    const b = all.find((x) => x.id === id)
    if (b) moveWithUndo(b, target.zone === TEMPORARY ? TEMPORARY : Number(target.zone), target.beforeId)
  }

  const holdRefreshes = useCallback((active: boolean) => {
    setDragging(active)
    sync.current.dragging = active
    if (active) return
    const { held } = sync.current
    sync.current.held = null
    held?.()
  }, [])

  const remove = useCallback(
    (b: Bookmark) => {
      setForm(null)
      setMenu(null)
      source
        .deleteBookmark(b.id)
        .then(async () => {
          await load()
          say(`${b.name} deleted`, () => {
            source
              .restoreBookmark(b.id)
              .then(async () => {
                await load()
                say(`${b.name} is back`)
              })
              .catch(fail)
          })
        })
        .catch(fail)
    },
    [source, load, say, fail],
  )

  const toggleFavorite = (b: Bookmark) => {
    setMenu(null)
    source
      .updateBookmark(b.id, {
        name: b.name,
        url: b.url,
        groupId: b.groupId,
        newGroupName: null,
        iconKind: b.iconKind,
        iconColor: b.iconColor,
        isFavorite: !b.isFavorite,
        isTemporary: b.isTemporary,
        isPrivate: b.isPrivate,
      })
      .then(() => load())
      .catch(fail)
  }

  const moveGroup = (g: Group, delta: -1 | 1) => {
    const ids = groups.map((x) => x.id)
    const i = ids.indexOf(g.id)
    const j = i + delta
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j] ?? g.id, g.id]
    source
      .reorderGroups(ids)
      .then(() => load())
      .catch(fail)
  }

  const edit = (b: Bookmark) => {
    setForm({ editing: b })
  }

  const openMenu = (b: Bookmark, anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect()
    const x = Math.min(r.left, window.innerWidth - 200)
    const y = r.bottom + 4 + 260 > window.innerHeight ? Math.max(8, r.top - 264) : r.bottom + 4
    setMenu({ b, x, y, moveOpen: false })
  }

  // ── render ──────────────────────────────────────────────────────────

  const addButton = (seed?: Seed) => () => {
    setForm({ editing: null, seed })
  }

  const header = (
    <header className="top">
      <div>
        <div className="hello">{arranging ? 'arranging' : `${greeting(new Date(now))}, friend`}</div>
        <h1 className="title kalam">{tab === 'settings' ? 'settings' : 'the dashboard'}</h1>
      </div>
      {tab === 'dashboard' && board && board.groups.length > 0 && (
        <div className="search desk-only">
          <input
            type="search"
            aria-label="Search bookmarks"
            placeholder="find your zen (search apps)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
            }}
          />
        </div>
      )}
      <span className="spacer" />
      <nav className="desk-nav desk-only" aria-label="Sections">
        <button type="button" className={tab === 'dashboard' ? 'on' : ''} onClick={() => setTab('dashboard')}>
          dashboard
        </button>
        <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}>
          settings
        </button>
      </nav>
      {tab === 'dashboard' && board && board.groups.length > 0 && (
        <>
          <button
            type="button"
            className={`edit-pill${arranging ? ' on' : ''}`}
            aria-pressed={arranging}
            onClick={() => {
              setArranging(!arranging)
              setQuery('')
            }}
          >
            {arranging ? 'done' : 'arrange'}
          </button>
          <button type="button" className="btn primary desk-only" onClick={addButton()}>
            + add bookmark
          </button>
        </>
      )}
    </header>
  )

  // In the board's first heading: the section is at the end, which is a long way down on a phone.
  const jump = split.temporary.length > 0 && (
    <a className="jump" href={`#${TEMPORARY}`}>
      {split.temporary.length} temporary <span aria-hidden="true">↓</span>
    </a>
  )

  let body: React.ReactNode
  if (tab === 'settings') {
    body = (
      <Settings
        compact={compact}
        setCompact={setCompact}
        autoRefresh={autoRefresh}
        setAutoRefresh={setAutoRefresh}
        onLock={() => {
          setLocked(true)
        }}
        onShowChangelog={setChangelogFrom}
      />
    )
  } else if (!board) {
    body = localError ? (
      <LocalBoardError
        error={localError}
        onRetry={() => void load()}
        onCopy={() => {
          void copyText(localBoard.savedText() ?? '').then((ok) => {
            say(ok ? 'copied the saved text' : "couldn't copy it here")
          })
        }}
        onStartOver={() => {
          try {
            localBoard.setAside()
          } catch (e) {
            fail(e)
            return
          }
          void load()
        }}
      />
    ) : loadFailed ? (
      <LoadError onRetry={() => void load()} lastTried={lastTried} now={now} />
    ) : showSkeleton ? (
      <Skeleton />
    ) : null
  } else if (board.groups.every((g) => g.bookmarks.length === 0) && !arranging) {
    body = <EmptyBoard local={local} onAdd={addButton()} />
  } else if (arranging) {
    body = (
      <Arrange
        local={local}
        groups={split.groups}
        temporary={split.temporary}
        onMove={moveTo}
        onDrop={drop}
        onDragging={holdRefreshes}
        onEdit={edit}
        onEditGroup={(g, edit) => {
          // Optimistic, so the group doesn't flash its old look while saving.
          setBoard((b) => b && { ...b, groups: b.groups.map((x) => (x.id === g.id ? { ...x, ...edit } : x)) })
          source
            .updateGroup(g.id, edit)
            .then(() => load())
            .catch(fail)
        }}
        onMoveGroup={moveGroup}
        onDeleteGroup={(g) => {
          source
            .deleteGroup(g.id)
            .then(() => load())
            .catch(fail)
        }}
        onNewGroup={(name, external) => {
          source
            .createGroup(name, external ? 'external' : 'normal', external ? 'plum' : 'terra')
            .then(() => load())
            .catch(fail)
        }}
      />
    )
  } else {
    body = (
      <>
        <div className="search phone-only">
          <input
            type="search"
            aria-label="Search bookmarks"
            placeholder="find your zen (search apps)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
            }}
          />
        </div>

        {loadFailed && (
          <div className="banner bad" role="status">
            <span aria-hidden="true">⚠</span>
            <div>
              <b>showing the last copy</b>Couldn't reach the site just now. Retrying every 15s.
            </div>
          </div>
        )}
        {pausedSince && (
          <div className="banner warnb" role="status">
            <span aria-hidden="true">◌</span>
            <div>
              <b>status checks paused</b>The checker hasn't reported since{' '}
              {new Date(pausedSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, so the
              dots are greyed out. Links still work.
            </div>
          </div>
        )}

        {q ? (
          results.length === 0 ? (
            <NoResults query={query.trim()} onAdd={addButton({ name: query.trim() })} />
          ) : (
            <Results
              results={results}
              groups={groups}
              now={now}
              paused={paused}
              local={local}
              onEdit={edit}
              onMenu={openMenu}
              onLocalFile={copyLocal}
            />
          )
        ) : (
          <>
            {favorites.length > 0 && (
              <section className="group">
                <div className="sec t-terra">favorites{jump}</div>
                <div className="fav-strip">
                  {favorites.map((b) => (
                    <FavCard
                      key={b.id}
                      b={b}
                      external={groupOf(b)?.kind === 'external'}
                      paused={paused}
                      local={local}
                      onLocalFile={copyLocal}
                    />
                  ))}
                </div>
              </section>
            )}
            <Groups
              groups={split.groups}
              temporary={split.temporary}
              jump={favorites.length === 0 && jump}
              now={now}
              paused={paused}
              local={local}
              onEdit={edit}
              onMenu={openMenu}
              onLocalFile={copyLocal}
              onAdd={(groupId) => {
                setForm({ editing: null, seed: { groupId } })
              }}
              onAddTemporary={addButton({ isTemporary: true, groupId: split.temporary[0]?.groupId })}
              onDrop={drop}
              onDragging={holdRefreshes}
            />
          </>
        )}
      </>
    )
  }

  return (
    <div className={`app${compact ? ' compact' : ''}`}>
      <main className="scroll">
        {header}
        {tab === 'dashboard' && !arranging && (
          <BoardSwitch mode={mode} onPick={onPick} takeFocus={takeFocus} />
        )}
        {body}
      </main>

      <nav className="tab-bar phone-only" aria-label="Sections">
        <button
          type="button"
          className={`tab-item${tab === 'dashboard' ? ' on' : ''}`}
          onClick={() => setTab('dashboard')}
        >
          <span className="tab-grid" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="tab-label">dashboard</span>
        </button>
        {tab === 'dashboard' && board && (
          <button type="button" className="tab-add" aria-label="Add bookmark" onClick={addButton()}>
            +
          </button>
        )}
        <button
          type="button"
          className={`tab-item${tab === 'settings' ? ' on' : ''}`}
          onClick={() => setTab('settings')}
        >
          <span className="tab-ring" aria-hidden="true" />
          <span className="tab-label">settings</span>
        </button>
      </nav>

      {menu && (
        <div
          className="menu-scrim"
          onClick={() => {
            setMenu(null)
          }}
        >
          <div
            className="menu"
            role="menu"
            style={{ left: menu.x, top: menu.y, maxHeight: `calc(100dvh - ${menu.y + 8}px)` }}
            onClick={(e) => {
              e.stopPropagation()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setMenu(null)
            }}
          >
            <button
              type="button"
              role="menuitem"
              autoFocus
              onClick={() => (setMenu(null), setForm({ editing: menu.b }))}
            >
              edit…
            </button>
            <button
              type="button"
              role="menuitem"
              aria-expanded={menu.moveOpen}
              onClick={() => setMenu({ ...menu, moveOpen: !menu.moveOpen })}
            >
              move to ▸
            </button>
            {menu.moveOpen &&
              destinations(groups, menu.b).map(({ to, label }) => (
                <button
                  type="button"
                  role="menuitem"
                  key={to}
                  className="sub"
                  onClick={() => {
                    setMenu(null)
                    moveWithUndo(menu.b, to, null)
                  }}
                >
                  {label}
                </button>
              ))}
            <button type="button" role="menuitem" onClick={() => toggleFavorite(menu.b)}>
              {menu.b.isFavorite ? '★ unfavorite' : '☆ favorite'}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null)
                // Undefined on plain http, whatever the type says.
                const clip = navigator.clipboard as Clipboard | undefined
                if (!clip) {
                  say("couldn't copy here (the browser needs https)")
                  return
                }
                void clip
                  .writeText(menu.b.url)
                  .then(() => {
                    say('URL copied')
                  })
                  .catch(() => {
                    say("couldn't copy here")
                  })
              }}
            >
              copy URL
            </button>
            <hr />
            <button type="button" role="menuitem" className="red" onClick={() => remove(menu.b)}>
              delete
            </button>
          </div>
        </div>
      )}

      {form && (
        <BookmarkForm
          source={source}
          local={local}
          groups={groups}
          editing={form.editing}
          seed={form.seed}
          onClose={() => {
            setForm(null)
          }}
          onSaved={(msg) => {
            setForm(null)
            say(msg)
            void load()
          }}
          onDelete={remove}
        />
      )}

      {changelogFrom && (
        <Changelog
          onClose={() => {
            setChangelogFrom(null)
            changelogFrom.focus()
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                const undo = toast.undo
                setToast(null)
                undo?.()
              }}
            >
              undo
            </button>
          )}
        </div>
      )}

      {showLock && (
        <LockScreen
          now={now}
          onUnlock={() => {
            setLocked(false)
          }}
        />
      )}
    </div>
  )
}
