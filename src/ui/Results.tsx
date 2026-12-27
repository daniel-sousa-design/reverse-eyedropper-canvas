import type { CSSProperties, PointerEvent as PE } from 'react'
import { ArrowUpRight, Sparkles, SquarePlus, Trash2 } from 'lucide-react'
import { Colors } from './LinkCard'
import { sourceName } from '../lib/sources'
import type { Match } from '../lib/search'
import { openCard, type Place } from '../lib/geometry'

/** The largest size that fits a space without changing proportions. */
export function fitIn(m: { w: number; h: number }, w: number, h: number) {
  const k = Math.min(w / (m.w || 1), h / (m.h || 1))
  return { w: (m.w || 1) * k, h: (m.h || 1) * k }
}

type Props = {
  places: Place[]
  /** The images on offer. An empty place is still being searched for. */
  matches: (Match | null)[]
  hex: string
  /** The image being dragged to the canvas. */
  carrying?: string
  onGrab: (m: Match, e: PE<HTMLElement>) => void
  onOpen: (m: Match, from: DOMRect) => void
  onLike: (m: Match) => void
  onPlace: (m: Match) => void
  onRemove: (m: Match) => void
}

/** Leans a card towards the cursor. */
function lean(e: PE<HTMLElement>) {
  if (e.pointerType !== 'mouse') return
  const el = e.currentTarget
  const r = el.getBoundingClientRect()
  const x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1))
  const y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1))
  el.style.setProperty('--x', x.toFixed(3))
  el.style.setProperty('--y', y.toFixed(3))
}
function settle(e: PE<HTMLElement>) {
  e.currentTarget.style.removeProperty('--x')
  e.currentTarget.style.removeProperty('--y')
}

export function Results({ places, matches, hex, carrying, onGrab, onOpen, onLike, onPlace, onRemove }: Props) {
  return (
    <div className={`arch ${carrying ? 'aside' : ''}`}>
      {places.map((p, i) => {
        const m = matches[i]
        const style = { left: p.x, top: p.y, width: p.w, height: p.h, rotate: `${p.turn}deg`, zIndex: i } as CSSProperties
        if (!m) return <div key={i} className="card wait" style={{ ...style, '--tint': hex } as CSSProperties} />
        const whole = openCard(m, p.w)
        const label = `${m.title}, ${Math.round(m.cover * 100)}% match, ${sourceName(m.source)}`
        return (
          <div
            key={m.id} className={`card ${carrying === m.id ? 'lifted' : ''}`}
            style={{ ...style, '--w': `${whole.w}px`, '--h': `${whole.h}px` } as CSSProperties}
            onPointerMove={lean} onPointerLeave={settle}
          >
            <button
              className="face" title={m.thumb ? label : `${label}. Opens the picture in a new tab.`} aria-label={`Open ${label}`}
              onPointerDown={(e) => onGrab(m, e)} onClick={(e) => onOpen(m, e.currentTarget.firstElementChild!.getBoundingClientRect())}
            >
              {m.thumb ? (
                <img className="pic" src={m.thumb} crossOrigin="anonymous" alt="" draggable={false} />
              ) : (
                <span className="pic tile">
                  <Colors list={m.colors} />
                  <strong>{m.title}</strong>
                  <small>{sourceName(m.source)} <ArrowUpRight size={11} /> <em>{Math.round(m.cover * 100)}%</em></small>
                </span>
              )}
            </button>
            <div className="quick">
              <button title="More like this one" aria-label="More like this one" onClick={() => onLike(m)}><Sparkles size={12} /></button>
              <button title="Add to canvas" aria-label="Add to canvas" onClick={() => onPlace(m)}><SquarePlus size={13} /></button>
              <a href={m.pageUrl} target="_blank" rel="noreferrer" title={`Open on ${sourceName(m.source)}`} aria-label={`Open on ${sourceName(m.source)}`}><ArrowUpRight size={13} /></a>
              <button title="Remove from these results" aria-label="Remove from these results" onClick={() => onRemove(m)}><Trash2 size={12} /></button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
