import { Fragment } from 'react'
import type { Bookmark, Group } from '../api'
import type { DropTarget } from '../drag/dropTarget'
import { useTileDrag } from '../drag/useTileDrag'
import { groupClass } from '../groupLook'
import { Tile } from './Tile'

interface Shared {
  groups: Group[]
  now: number
  paused: boolean
  local: boolean
  onEdit: (b: Bookmark) => void
  onMenu: (b: Bookmark, anchor: HTMLElement) => void
  onLocalFile: (b: Bookmark) => void
}

interface GroupsProps extends Shared {
  onAdd: (groupId: number) => void
  onDrop: (id: number, target: DropTarget) => void
  onDragging: (active: boolean) => void
}

/** Where the dragged tile will land, as tall as the tile. */
export function DropSlot({ height }: { height: number }) {
  return <div className="drop-slot" style={{ height }} />
}

const find = (groups: Group[], id: number) => groups.flatMap((g) => g.bookmarks).find((b) => b.id === id)

/** The board's groups. Tiles can be dragged within a group and to another one. */
export function Groups({ groups, onAdd, onDrop, onDragging, onEdit, ...tile }: GroupsProps) {
  const { root, drag, start, ownsContextMenu } = useTileDrag({
    onDrop,
    onActive: onDragging,
    onHold: (id) => {
      const b = find(groups, id)
      if (b) onEdit(b)
    },
  })

  return (
    <div ref={root} className={drag ? 'dragging' : undefined}>
      {groups.map((g) => {
        const slot = drag?.target.zone === String(g.id) ? drag : null
        return (
          <section className={groupClass(g)} key={g.id} data-drop-zone={g.id}>
            <h2 className={`sec t-${g.color}`}>
              {g.name} <span className="count">{g.bookmarks.length}</span>
            </h2>
            <div className="grid">
              {g.bookmarks.map((b) => (
                <Fragment key={b.id}>
                  {slot?.target.beforeId === b.id && <DropSlot height={slot.height} />}
                  <Tile
                    b={b}
                    group={g}
                    {...tile}
                    lifted={drag?.id === b.id}
                    onPress={(e) => start(e, b.id, 'tile')}
                    ownsContextMenu={ownsContextMenu}
                  />
                </Fragment>
              ))}
              {slot?.target.beforeId === null && <DropSlot height={slot.height} />}
              <button type="button" className="add-tile" onClick={() => onAdd(g.id)}>
                + add to {g.name}
              </button>
            </div>
          </section>
        )
      })}
    </div>
  )
}

/** Search results: a flat list, so nothing to drag. A touch hold still opens edit. */
export function Results({ results, groups, onEdit, ...tile }: Shared & { results: Bookmark[] }) {
  const { root, start, ownsContextMenu } = useTileDrag({
    onHold: (id) => {
      const b = find(groups, id)
      if (b) onEdit(b)
    },
  })

  return (
    <section className="group">
      <div className="sec t-terra">results</div>
      <div className="grid" ref={root}>
        {results.map((b) => {
          const g = groups.find((x) => x.id === b.groupId)
          return g ? (
            <Tile
              key={b.id}
              b={b}
              group={g}
              {...tile}
              lifted={false}
              onPress={(e) => start(e, b.id, 'hold')}
              ownsContextMenu={ownsContextMenu}
            />
          ) : null
        })}
      </div>
    </section>
  )
}
