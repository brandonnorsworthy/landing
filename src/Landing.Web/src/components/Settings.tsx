interface Props {
  compact: boolean
  setCompact: (v: boolean) => void
  autoRefresh: boolean
  setAutoRefresh: (v: boolean) => void
  onLock: () => void
  /** Gets the button, so focus can go back to it. */
  onShowChangelog: (from: HTMLButtonElement) => void
}

/** Per-device settings (kept in this browser). The Earthy mode toggle from the prototype is gone: it did nothing. */
export function Settings({
  compact,
  setCompact,
  autoRefresh,
  setAutoRefresh,
  onLock,
  onShowChangelog,
}: Props) {
  return (
    <div className="settings">
      <h1 className="title kalam">settings</h1>
      <div className="switches">
        <label className="sw">
          <span className="txt">
            <b>Auto-refresh status</b>
            <span>reload the shared board every 30 seconds</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="toggle"
            checked={autoRefresh}
            onChange={(e) => {
              setAutoRefresh(e.target.checked)
            }}
          />
        </label>
        <label className="sw">
          <span className="txt">
            <b>Compact density</b>
            <span>smaller tiles, more on screen</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="toggle"
            checked={compact}
            onChange={(e) => {
              setCompact(e.target.checked)
            }}
          />
        </label>
      </div>
      <p className="hint settings-note">These settings are saved on this device only.</p>
      <button type="button" className="lock-btn" onClick={onLock}>
        lock the dashboard
      </button>
      <p className="hint settings-note">
        The lock screen is just a screensaver: one tap opens it. It comes back after 2 minutes idle.
      </p>
      <button
        type="button"
        className="version-btn"
        aria-haspopup="dialog"
        onClick={(e) => {
          onShowChangelog(e.currentTarget)
        }}
      >
        landing {__APP_VERSION__} · what&apos;s new
      </button>
    </div>
  )
}
