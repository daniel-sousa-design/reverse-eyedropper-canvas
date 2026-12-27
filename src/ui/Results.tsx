import { ArrowUpRight, Sparkles, X } from 'lucide-react'
import { sourceName } from '../lib/sources'
import type { Match } from '../lib/search'
import type { Rect } from '../lib/types'

/** The largest size that fits the slot without changing proportions. */
export function fitIn(m: { w: number; h: number }, w: number, h: number) {
  const k = Math.min(w / (m.w || 1), h / (m.h || 1))
  return { w: (m.w || 1) * k, h: (m.h || 1) * k }
}
const CAPTION = 32

type Props = {
  /** The middle of the picker, so images can sit close to it. Null when it's minimized. */
  center: number | null
  slots: Rect[]
  matches: (Match | null)[]
  busy: boolean
  hex: string
  carrying?: string
  onPick: (m: Match, size: { w: number; h: number }, e: React.MouseEvent) => void
  onLike: (m: Match) => void
  onDismiss: (m: Match) => void
}

export function Results({ center, slots, matches, busy, hex, carrying, onPick, onLike, onDismiss }: Props) {
  return (
    <div className="results">
      {slots.map((s, i) => {
        const m = matches[i]
        const style = { left: s.x, top: s.y, width: s.w, height: s.h }
        if (!m) return busy ? <div key={i} className="slot wait" style={style}><i style={{ background: hex }} /></div> : null
        const size = fitIn(m, s.w, s.h - CAPTION)
        return (
          <figure key={m.id} className={`slot ${center === null ? 'low' : s.x + s.w < center ? 'end' : s.x > center ? 'start' : ''} ${carrying === m.id ? 'lifted' : ''}`} style={{ ...style, animationDelay: `${i * 35}ms` }}>
            <div className="shot" style={{ width: size.w, height: size.h }}>
              <button className="pick" title="Pick up, then click the canvas to place it" aria-label={`Pick up ${m.title}`} onClick={(e) => onPick(m, size, e)}>
                <img src={m.thumb} crossOrigin="anonymous" alt={m.title} draggable={false} />
              </button>
              <button className="corner" title="Remove" aria-label="Remove" onClick={() => onDismiss(m)}><X size={12} /></button>
              <button className="like" onClick={() => onLike(m)}><Sparkles size={12} /> More like this one</button>
            </div>
            <figcaption style={{ width: Math.max(size.w, 130) }}>
              <a href={m.pageUrl} target="_blank" rel="noreferrer" title={[m.title, m.credit].filter(Boolean).join('. ')}>
                <span>{m.title}</span> <ArrowUpRight size={11} />
              </a>
              <small><i style={{ background: hex }} /><span>{Math.round(m.cover * 100)}% match, {sourceName(m.source)}</span></small>
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}
