import { useEffect, useId, useRef } from 'react'
import { parseChangelog } from '../changelog'

const RELEASES = parseChangelog(__CHANGELOG__)

/** "what's new". A native modal dialog: bottom sheet on phone, centered on desktop (CSS decides). */
export function Changelog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  // A drag that starts inside and ends on the backdrop must not close it.
  const pressedBackdrop = useRef(false)
  const titleId = useId()

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal()
  }, [])

  const close = () => ref.current?.close()

  return (
    <dialog
      ref={ref}
      className="changelog"
      aria-labelledby={titleId}
      // Fired by the close button, the backdrop and Esc alike.
      onClose={onClose}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close()
      }}
    >
      <div className="changelog-box">
        <div className="sheet-head">
          <h2 id={titleId} className="kalam">
            what&apos;s new
          </h2>
          <button type="button" className="link-btn changelog-close" onClick={close}>
            close
          </button>
        </div>
        {/* Focusable so the keyboard can scroll it. */}
        <div className="changelog-list" role="region" aria-label="Versions" tabIndex={0}>
          {RELEASES.map((r) => (
            <section key={r.version}>
              <h3>
                {r.version} <time dateTime={r.date}>{r.date}</time>
              </h3>
              {r.groups.map((g) => (
                <div key={g.title}>
                  <h4>{g.title}</h4>
                  <ul>
                    {g.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  )
}
