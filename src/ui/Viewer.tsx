import { useCallback, useEffect, useRef, useState, type PointerEvent as PE } from 'react'
import { ArrowUpRight, Minus, Plus, Sparkles, SquarePlus, Trash2, X } from 'lucide-react'
import { clampView, zoomAt } from '../lib/geometry'
import { largest, sourceName } from '../lib/sources'
import type { Match } from '../lib/search'
import type { Camera } from '../lib/types'
import { fitIn } from './Results'

type Props = {
  match: Match
  hex: string
  view: { w: number; h: number }
  /** Where the card was, so the image can grow out of it. */
  from: DOMRect
  onClose: () => void
  onLike: () => void
  onPlace: () => void
  onRemove: () => void
}

const WHOLE: Camera = { x: 0, y: 0, z: 1 }

export function Viewer({ match: m, hex, view, from, onClose, onLike, onPlace, onRemove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [src, setSrc] = useState(m.thumb)
  const [aim, setAim] = useState(WHOLE)

  // Room for the buttons below, and some air around.
  const size = fitIn(m, Math.min(view.w - 32, view.w * 0.84), Math.max(120, view.h - 190))
  const box = { x: (view.w - size.w) / 2, y: 36 + (view.h - 154 - size.h) / 2, ...size }
  const camera = clampView(aim, box, view)
  const latest = useRef({ box, view })
  latest.current = { box, view }
  const move = useCallback((next: (c: Camera) => Camera) => {
    const { box, view } = latest.current
    setAim((c) => clampView(next(clampView(c, box, view)), box, view))
  }, [])
  const zoom = (k: number) => move((c) => zoomAt(c, box.x + box.w / 2, box.y + box.h / 2, c.z * k))

  useEffect(() => {
    dialog.current!.showModal()
    const to = image.current!.getBoundingClientRect()
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      image.current!.animate(
        [{ transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.height / to.height})` }, { transform: 'none' }],
        { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
      )
  }, [])

  // The preview shows at once, and the sharp version takes over when it's ready.
  useEffect(() => {
    let gone = false
    largest(m).then((url) => {
      if (gone || url === m.thumb) return
      const img = new Image()
      img.onload = () => !gone && setSrc(url)
      img.src = url
    })
    return () => {
      gone = true
    }
  }, [m])

  useEffect(() => {
    const el = dialog.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1)
      const speed = e.ctrlKey ? 0.01 : 0.002
      move((c) => zoomAt(c, e.clientX, e.clientY, c.z * Math.exp(-Math.max(-120, Math.min(120, delta)) * speed)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [move])

  // One finger or the mouse moves the image, two fingers zoom it.
  const held = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(false)
  const read = () => {
    const [a, b = a] = [...held.current.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  const press = (e: PE<HTMLDivElement>) => {
    if (e.button !== 0) return
    if (!held.current.size) moved.current = false
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const drag = (e: PE) => {
    const at = held.current.get(e.pointerId)
    if (!at || (!moved.current && Math.hypot(e.clientX - at.x, e.clientY - at.y) < 4)) return
    moved.current = true
    const was = read()
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const now = read()
    move((c) => zoomAt({ ...c, x: c.x + now.x - was.x, y: c.y + now.y - was.y }, now.x, now.y, was.d && now.d ? (c.z * now.d) / was.d : c.z))
  }
  const lift = (e: PE) => {
    if (!held.current.delete(e.pointerId) || moved.current || e.type === 'pointercancel') return
    const r = image.current!.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose()
  }

  return (
    <dialog ref={dialog} className="viewer" aria-label={m.title} tabIndex={-1} onClose={onClose} onKeyDown={(e) => {
      e.stopPropagation()
      if (e.key === '+' || e.key === '=') zoom(1.4)
      if (e.key === '-') zoom(1 / 1.4)
      if (e.key === '0') move(() => WHOLE)
    }}>
      <div
        className={`stage ${camera.z > 1 ? 'zoomed' : ''}`} onPointerDown={press} onPointerMove={drag} onPointerUp={lift} onPointerCancel={lift}
        onDoubleClick={(e) => move((c) => (c.z > 1 ? WHOLE : zoomAt(c, e.clientX, e.clientY, 2.5)))}
      >
        <div className="lens" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}>
          <img ref={image} src={src} alt={m.title} draggable={false} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
        </div>
      </div>
      <button className="panel icon shut" title="Close (Esc)" aria-label="Close" onClick={onClose}><X size={16} /></button>
      <div className="panel about">
        <a href={m.pageUrl} target="_blank" rel="noreferrer" title={[m.title, m.credit].filter(Boolean).join('. ')}>
          <span>{m.title}</span> <ArrowUpRight size={12} />
        </a>
        <small><i style={{ background: hex }} /><span>{[`${Math.round(m.cover * 100)}% match`, sourceName(m.source), m.credit].filter(Boolean).join(', ')}</span></small>
        <div className="tools">
          <button className="icon" title="Zoom out" aria-label="Zoom out" disabled={camera.z <= 1} onClick={() => zoom(1 / 1.4)}><Minus size={14} /></button>
          <button className="zoom" title="Show the whole image" onClick={() => move(() => WHOLE)}>{Math.round(camera.z * 100)}%</button>
          <button className="icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.4)}><Plus size={14} /></button>
          <span className="rule" />
          <button className="tool" onClick={onLike}><Sparkles size={13} /> More like this one</button>
          <button className="tool" onClick={onPlace}><SquarePlus size={14} /> Add to canvas</button>
          <button className="icon" title="Remove from these results" aria-label="Remove from these results" onClick={onRemove}><Trash2 size={14} /></button>
        </div>
      </div>
    </dialog>
  )
}
