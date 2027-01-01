import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { Bookmark, BorderStyle, Group, GroupEdit } from '../api'
import type { DropTarget } from '../drag/dropTarget'
import { useTileDrag } from '../drag/useTileDrag'
import { groupClass } from '../groupLook'
import { TEMPORARY, destinations, temporaryBefore } from '../temporary'
import { PALETTE, displayUrl } from '../util'
import { DropSlot } from './Groups'
import { BookmarkIcon } from './Tile'

interface Props {
  /** The browser's own board: nothing there is status-checked, so groups have no "external" choice. */
  local: boolean
  /** Without their temporary bookmarks. */
  groups: Group[]
  temporary: Bookmark[]
  onMove: (id: number, groupId: number, beforeId: number | null) => void
  onDrop: (id: number, target: DropTarget) => void
  onDragging: (active: boolean) => void
  onEdit: (b: Bookmark) => void
  onEditGroup: (g: Group, edit: GroupEdit) => void
  onMoveGroup: (g: Group, delta: -1 | 1) => void
  onDeleteGroup: (g: Group) => void
  onNewGroup: (name: string, external: boolean) => void
}

/**
 * Arrange mode: drag a tile by its handle (mouse or touch) to reorder or move it between groups,
 * or use ↑/↓ and "move to" without dragging. Tiles don't open as links here.
 */
export function Arrange({
  local,
  groups,
  temporary,
  onMove,
  onDrop,
  onDragging,
  onEdit,
  onEditGroup,
  onMoveGroup,
  onDeleteGroup,
  onNewGroup,
}: Props) {
  const { root, drag, start } = useTileDrag({ onDrop, onActive: onDragging })
  const [editing, setEditing] = useState<{ id: number; draft: GroupEdit } | null>(null)
  // The group whose editor just closed: its name button takes the focus back.
  const refocus = useRef<number | null>(null)
  const [newName, setNewName] = useState('')
  const [newExternal, setNewExternal] = useState(false)

  // Edits show live, so anything but cancel keeps them: done, opening another group, or leaving arrange mode.
  const saveEditing = () => {
    if (!editing) return
    const g = groups.find((x) => x.id === editing.id)
    if (!g) return
    const edit = { ...editing.draft, name: editing.draft.name.trim() || g.name }
    const keys = ['name', 'color', 'borderStyle', 'background'] as const
    if (keys.some((k) => edit[k] !== g[k])) onEditGroup(g, edit)
  }
  const saveOnLeave = useRef(saveEditing)
  useLayoutEffect(() => {
    saveOnLeave.current = saveEditing
  })
  useLayoutEffect(
    () => () => {
      saveOnLeave.current()
    },
    [],
  )

  const over = drag?.target.zone === TEMPORARY ? drag : null
  const landsBefore = over && temporaryBefore(temporary, over.id)

  return (
    <div ref={root} className={`arrange${drag ? ' dragging' : ''}`}>
      {groups.map((g, gi) => {
        const slot = drag?.target.zone === String(g.id) ? drag : null
        const hidden = temporary.filter((b) => b.groupId === g.id).length
        const draft = editing?.id === g.id ? editing.draft : null
        const look = draft ?? g
        const close = () => {
          refocus.current = g.id
          setEditing(null)
        }
        return (
          <section className={groupClass(look)} key={g.id} data-drop-zone={g.id}>
            <div className={`sec t-${look.color} arrange-head`}>
              <button
                type="button"
                className="link-btn sec-name"
                aria-label={`Edit group ${g.name}`}
                aria-expanded={draft !== null}
                ref={(el) => {
                  if (el && refocus.current === g.id) {
                    refocus.current = null
                    el.focus()
                  }
                }}
                onClick={() => {
                  if (draft) return
                  saveEditing()
                  const { name, color, borderStyle, background } = g
                  setEditing({ id: g.id, draft: { name, color, borderStyle, background } })
                }}
              >
                {look.name} ✎{g.kind === 'external' && <span className="count"> external</span>}
              </button>
              <span className="arrange-group-btns">
                <button
                  type="button"
                  className="mini-btn"
                  disabled={gi === 0}
                  aria-label={`Move ${g.name} up`}
                  onClick={() => onMoveGroup(g, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={gi === groups.length - 1}
                  aria-label={`Move ${g.name} down`}
                  onClick={() => onMoveGroup(g, 1)}
                >
                  ↓
                </button>
                {g.bookmarks.length + hidden === 0 && (
                  <button type="button" className="mini-btn red" onClick={() => onDeleteGroup(g)}>
                    delete group
                  </button>
                )}
              </span>
            </div>
            {draft && (
              <GroupEditor
                draft={draft}
                onChange={(next) => {
                  setEditing({ id: g.id, draft: next })
                }}
                onCancel={close}
                onDone={() => {
                  saveEditing()
                  close()
                }}
              />
            )}
            <div className="grid arrange-list">
              {g.bookmarks.map((b, i) => (
                <Fragment key={b.id}>
                  {slot?.target.beforeId === b.id && <DropSlot height={slot.height} />}
                  <ArrangeTile
                    b={b}
                    groups={groups}
                    arrows={{
                      up: i > 0 ? () => onMove(b.id, g.id, g.bookmarks[i - 1]?.id ?? null) : null,
                      down:
                        i < g.bookmarks.length - 1
                          ? () => onMove(b.id, g.id, g.bookmarks[i + 2]?.id ?? null)
                          : null,
                    }}
                    lifted={drag?.id === b.id}
                    onHandleDown={(e) => {
                      e.preventDefault()
                      start(e, b.id, 'handle')
                    }}
                    onDrop={onDrop}
                    onEdit={onEdit}
                  />
                </Fragment>
              ))}
              {slot?.target.beforeId === null && <DropSlot height={slot.height} />}
              {g.bookmarks.length === 0 && !slot && (
                <div className="empty-group">
                  empty: drag a tile here
                  {hidden > 0 &&
                    ` (${hidden} temporary ${hidden === 1 ? 'tile belongs' : 'tiles belong'} to this group)`}
                </div>
              )}
            </div>
          </section>
        )
      })}
      <section className={`group temporary${over ? ' over' : ''}`} data-drop-zone={TEMPORARY}>
        <div className="sec">
          temporary <span className="count">{temporary.length}</span>
        </div>
        <div className="grid arrange-list">
          {temporary.map((b) => (
            <Fragment key={b.id}>
              {over && landsBefore === b.id && <DropSlot height={over.height} />}
              <ArrangeTile
                b={b}
                groups={groups}
                arrows={null}
                lifted={drag?.id === b.id}
                onHandleDown={(e) => {
                  e.preventDefault()
                  start(e, b.id, 'handle')
                }}
                onDrop={onDrop}
                onEdit={onEdit}
              />
            </Fragment>
          ))}
          {over && landsBefore === null && <DropSlot height={over.height} />}
          {temporary.length === 0 && !over && (
            <div className="empty-group">empty: drag a tile here to make it temporary</div>
          )}
        </div>
      </section>

      <form
        className="new-group"
        onSubmit={(e) => {
          e.preventDefault()
          if (!newName.trim()) return
          onNewGroup(newName.trim(), newExternal)
          setNewName('')
          setNewExternal(false)
        }}
      >
        <input
          className="input"
          placeholder="new group name"
          aria-label="New group name"
          maxLength={40}
          value={newName}
          onChange={(e) => {
            setNewName(e.target.value)
          }}
        />
        {!local && (
          <label className="check">
            <input
              type="checkbox"
              checked={newExternal}
              onChange={(e) => {
                setNewExternal(e.target.checked)
              }}
            />
            external links (no status checks)
          </label>
        )}
        <button type="submit" className="btn ghost">
          + add group
        </button>
      </form>
    </div>
  )
}

interface TileProps {
  b: Bookmark
  groups: Group[]
  /** null in the temporary section, whose order is fixed. */
  arrows: { up: (() => void) | null; down: (() => void) | null } | null
  lifted: boolean
  onHandleDown: (e: React.PointerEvent<HTMLButtonElement>) => void
  onDrop: (id: number, target: DropTarget) => void
  onEdit: (b: Bookmark) => void
}

function ArrangeTile({ b, groups, arrows, lifted, onHandleDown, onDrop, onEdit }: TileProps) {
  return (
    <div className={`tile arrange-tile${lifted ? ' lifted floating' : ''}`} data-tile-id={b.id}>
      <button type="button" className="handle" aria-label={`Drag ${b.name}`} onPointerDown={onHandleDown}>
        {Array.from({ length: 6 }, (_, i) => (
          <i key={i} />
        ))}
      </button>
      <BookmarkIcon b={b} size={34} />
      <button
        type="button"
        className="tile-body link-btn"
        onClick={() => {
          onEdit(b)
        }}
      >
        <span className="tile-name">{b.name}</span>
        <span className="tile-url">{displayUrl(b.url)}</span>
      </button>
      <span className="arrange-btns">
        {arrows && (
          <>
            <button
              type="button"
              className="mini-btn"
              disabled={!arrows.up}
              aria-label={`Move ${b.name} up`}
              onClick={() => arrows.up?.()}
            >
              ↑
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={!arrows.down}
              aria-label={`Move ${b.name} down`}
              onClick={() => arrows.down?.()}
            >
              ↓
            </button>
          </>
        )}
        <select
          className="mini-select"
          aria-label={`Move ${b.name} to group`}
          value=""
          onChange={(e) => {
            onDrop(b.id, { zone: e.target.value, beforeId: null })
          }}
        >
          <option value="" disabled>
            move to…
          </option>
          {destinations(groups, b).map(({ to, label }) => (
            <option key={to} value={to}>
              {label}
            </option>
          ))}
        </select>
      </span>
    </div>
  )
}

const BORDERS: BorderStyle[] = ['none', 'solid', 'dashed', 'dotted']

interface EditorProps {
  draft: GroupEdit
  onChange: (draft: GroupEdit) => void
  onDone: () => void
  onCancel: () => void
}

function GroupEditor({ draft, onChange, onDone, onCancel }: EditorProps) {
  return (
    <form
      className="group-editor"
      aria-label="Edit group"
      onSubmit={(e) => {
        e.preventDefault()
        onDone()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
    >
      <input
        className="input"
        aria-label="Group name"
        maxLength={40}
        autoFocus
        value={draft.name}
        onChange={(e) => {
          onChange({ ...draft, name: e.target.value })
        }}
      />
      <fieldset>
        <legend>color</legend>
        <div className="pick-grid">
          {PALETTE.map((c) => (
            <label key={c} className="pick">
              <input
                type="radio"
                name="group-color"
                aria-label={c}
                checked={draft.color === c}
                onChange={() => {
                  onChange({ ...draft, color: c })
                }}
              />
              <span className={`pick-swatch c-${c}`} />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>border</legend>
        <div className={`pick-grid borders gc-${draft.color}`}>
          {BORDERS.map((style) => (
            <label key={style} className="pick">
              <input
                type="radio"
                name="group-border"
                checked={draft.borderStyle === style}
                onChange={() => {
                  onChange({ ...draft, borderStyle: style })
                }}
              />
              <span className="pick-border">
                <span className={`pick-line bd-${style}`} />
                {style}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>background</legend>
        <div className="pick-grid tints">
          {['none', ...PALETTE].map((key) => (
            <label key={key} className="pick">
              <input
                type="radio"
                name="group-background"
                aria-label={key}
                checked={draft.background === key}
                onChange={() => {
                  onChange({ ...draft, background: key })
                }}
              />
              <span className={`pick-tint tint-${key}`}>{key === 'none' && 'none'}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="editor-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          cancel
        </button>
        <button type="submit" className="btn primary">
          done
        </button>
      </div>
    </form>
  )
}
