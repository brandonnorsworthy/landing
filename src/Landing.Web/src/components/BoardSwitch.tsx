export type BoardMode = 'shared' | 'browser'

const OPTIONS: { mode: BoardMode; label: string }[] = [
  { mode: 'shared', label: 'shared' },
  { mode: 'browser', label: 'this browser' },
]

interface Props {
  mode: BoardMode
  onPick: (mode: BoardMode) => void
  /** True once, right after a switch: the new board's control takes the focus back. */
  takeFocus: () => boolean
}

/** Which board is on screen: the server's, or the one kept only in this browser. */
export function BoardSwitch({ mode, onPick, takeFocus }: Props) {
  return (
    <div className="board-switch">
      <div className="segmented" role="group" aria-label="Which board">
        {OPTIONS.map((o) => (
          <button
            type="button"
            key={o.mode}
            aria-pressed={mode === o.mode}
            ref={(el) => {
              if (el && mode === o.mode && takeFocus()) el.focus()
            }}
            onClick={() => {
              if (mode !== o.mode) onPick(o.mode)
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      {mode === 'browser' && (
        <p className="board-note">only in this browser: clearing browser data erases it</p>
      )}
    </div>
  )
}
