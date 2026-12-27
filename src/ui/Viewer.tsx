import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as PE, type Ref } from 'react'
import { ArrowUpRight, Minus, Plus, Sparkles, SquarePlus, Trash2, X } from 'lucide-react'
import { clampView, swipe, zoomAt, type Swipe } from '../lib/geometry'
import { largest, sourceName } from '../lib/sources'
import type { Match } from '../lib/search'
import type { Camera } from '../lib/types'
import { LinkCard } from './LinkCard'
import { fitIn } from './Results'

type Props = {
  /** All the images on offer. They stand in a row, with the open one in the middle. */
  matches: Match[]
  match: Match
  hex: string
  view: { w: number; h: number }
  /** Where the card was, so the image can grow out of it. */
  from: DOMRect
  onShow: (m: Match) => void
  onClose: () => void
  onLike: () => void
  onPlace: () => void
  onRemove: () => void
}

const WHOLE: Camera = { x: 0, y: 0, z: 1 }

/** The preview shows at once. The sharp version takes over when it's ready, and only loads for images in or next to the middle. */
function Picture({ match: m, near, ref }: { match: Match; near: boolean; ref: Ref<HTMLImageElement> }) {
  const [src, setSrc] = useState(m.thumb)
  useEffect(() => {
    if (!near || src !== m.thumb) return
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
  }, [m, near, src])
  // The card already loaded the preview this way, so it shows without a new download.
  return <img ref={ref} crossOrigin={src === m.thumb ? 'anonymous' : undefined} src={src} alt={m.title} draggable={false} />
}

export function Viewer({ matches, match: m, hex, view, from, onShow, onClose, onLike, onPlace, onRemove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const image = useRef<HTMLImageElement>(null)
  // The zoom belongs to one image, so the next one starts whole.
  const [aim, setAim] = useState({ id: m.id, camera: WHOLE })
  if (aim.id !== m.id) setAim({ id: m.id, camera: WHOLE })
  /** How far the row is being dragged sideways. */
  const [pull, setPull] = useState(0)

  // Room for the buttons below, and for the images at the sides.
  const phone = view.w < 780
  const gap = phone ? 14 : 36
  const wide = matches.length === 1 ? 0.84 : phone ? 0.78 : 0.62
  const sizes = matches.map((x) => fitIn(x, Math.min(view.w - 32, view.w * wide, x.thumb ? Infinity : 480), Math.max(120, view.h - 190)))
  const centers: number[] = []
  sizes.forEach((s, i) => centers.push(i ? centers[i - 1] + sizes[i - 1].w / 2 + gap + s.w / 2 : 0))
  const at = Math.max(0, matches.findIndex((x) => x.id === m.id))
  const size = sizes[at]
  const box = { x: (view.w - size.w) / 2, y: 36 + (view.h - 154 - size.h) / 2, ...size }
  const camera = clampView(aim.camera, box, view)
  const latest = useRef({ box, view, m, at, matches, onShow })
  latest.current = { box, view, m, at, matches, onShow }
  const move = useCallback((next: (c: Camera) => Camera) => {
    const { box, view, m } = latest.current
    // A card without a picture has nothing to look at up close.
    if (!m.thumb) return
    setAim((a) => ({ id: m.id, camera: clampView(next(clampView(a.camera, box, view)), box, view) }))
  }, [])
  const zoom = (k: number) => move((c) => zoomAt(c, box.x + box.w / 2, box.y + box.h / 2, c.z * k))
  const step = useCallback((by: number) => {
    const { at, matches, onShow } = latest.current
    const next = matches[at + by]
    if (next) onShow(next)
  }, [])

  useLayoutEffect(() => {
    dialog.current!.showModal()
    const el = image.current
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const to = el.getBoundingClientRect()
    el.animate(
      [{ transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.height / to.height})` }, { transform: 'none' }],
      { duration: 260, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    )
  }, [])

  // Scrolling up and down zooms. Scrolling sideways, also with Shift held, goes to the next image.
  useEffect(() => {
    const el = dialog.current!
    let state: Swipe = { sum: 0, last: 0, time: 0, done: false }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : 1
      const dx = (e.shiftKey ? e.deltaX || e.deltaY : e.deltaX) * unit
      const dy = e.shiftKey ? 0 : e.deltaY * unit
      const sideways = !e.ctrlKey && Math.abs(dx) > Math.abs(dy)
      if (sideways) {
        const next = swipe(state, dx, e.timeStamp)
        state = next.state
        if (next.step) step(next.step)
        return
      }
      // The tail of a sideways swipe often drifts up or down.
      if (!e.ctrlKey && state.sum && e.timeStamp - state.time < 120) return
      const speed = e.ctrlKey ? 0.01 : 0.002
      move((c) => zoomAt(c, e.clientX, e.clientY, c.z * Math.exp(-Math.max(-120, Math.min(120, dy)) * speed)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [move, step])

  // One finger or the mouse moves a zoomed image, or the row when nothing is zoomed. Two fingers zoom.
  const held = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(false)
  const start = useRef<number | null>(null)
  const read = () => {
    const [a, b = a] = [...held.current.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  const press = (e: PE<HTMLDivElement>) => {
    if (e.button !== 0) return
    if (!held.current.size) moved.current = false
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    start.current = held.current.size === 1 && camera.z <= 1 ? e.clientX : null
    if (held.current.size > 1) setPull(0)
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const drag = (e: PE) => {
    const from = held.current.get(e.pointerId)
    if (!from || (!moved.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4)) return
    moved.current = true
    if (start.current !== null) {
      const by = e.clientX - start.current
      // At either end the row gives a little and comes back.
      return setPull(matches[at - Math.sign(by)] ? by : by / 4)
    }
    const was = read()
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const now = read()
    move((c) => zoomAt({ ...c, x: c.x + now.x - was.x, y: c.y + now.y - was.y }, now.x, now.y, was.d && now.d ? (c.z * now.d) / was.d : c.z))
  }
  const lift = (e: PE) => {
    if (!held.current.delete(e.pointerId)) return
    const by = start.current === null ? 0 : e.clientX - start.current
    start.current = null
    setPull(0)
    if (e.type === 'pointercancel') return
    if (moved.current) {
      if (Math.abs(by) > 60) step(-Math.sign(by))
      return
    }
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-id]')?.dataset.id
    if (!hit) onClose()
    else if (hit !== m.id) onShow(matches.find((x) => x.id === hit)!)
    else if (!m.thumb) window.open(m.pageUrl, '_blank', 'noreferrer')
  }

  return (
    <dialog ref={dialog} className="viewer" aria-label={m.title} tabIndex={-1} onClose={onClose} onKeyDown={(e) => {
      e.stopPropagation()
      if (e.key === '+' || e.key === '=') zoom(1.4)
      if (e.key === '-') zoom(1 / 1.4)
      if (e.key === '0') move(() => WHOLE)
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === 'ArrowRight') step(1)
    }}>
      <div
        className={`stage ${camera.z > 1 ? 'zoomed' : ''}`} onPointerDown={press} onPointerMove={drag} onPointerUp={lift} onPointerCancel={lift}
        onDoubleClick={(e) => {
          // The first click of the two may have brought this image to the middle.
          if (e.clientX > box.x && e.clientX < box.x + box.w) move((c) => (c.z > 1 ? WHOLE : zoomAt(c, e.clientX, e.clientY, 2.5)))
        }}
      >
        <div className={`strip ${pull ? 'held' : ''}`} style={{ transform: `translateX(${pull - centers[at]}px)` }}>
          {matches.map((x, i) => {
            const s = sizes[i]
            const here = i === at
            return (
              <div
                key={x.id} data-id={x.id} className={`slide ${here ? 'here' : ''} ${x.thumb ? '' : 'linked'}`} aria-hidden={!here}
                style={{
                  left: view.w / 2 + centers[i] - s.w / 2, top: 36 + (view.h - 154 - s.h) / 2, width: s.w, height: s.h,
                  transform: here ? `translate(${(camera.z - 1) * box.x + camera.x}px, ${(camera.z - 1) * box.y + camera.y}px) scale(${camera.z})` : undefined,
                }}
              >
                {x.thumb ? <Picture match={x} near={Math.abs(i - at) <= 1} ref={here ? image : null} /> : <LinkCard {...x} w={s.w} h={s.h} />}
              </div>
            )
          })}
        </div>
      </div>
      <button className="panel icon shut" title="Close (Esc)" aria-label="Close" onClick={onClose}><X size={16} /></button>
      <div className="panel about">
        <a href={m.pageUrl} target="_blank" rel="noreferrer" title={[m.title, m.credit].filter(Boolean).join('. ')}>
          <span>{m.title}</span> <ArrowUpRight size={12} />
        </a>
        <small><i style={{ background: hex }} /><span>{[`${Math.round(m.cover * 100)}% match`, sourceName(m.source), m.credit].filter(Boolean).join(', ')}</span></small>
        <div className="tools">
          {m.thumb && (
            <>
              <button className="icon" title="Zoom out" aria-label="Zoom out" disabled={camera.z <= 1} onClick={() => zoom(1 / 1.4)}><Minus size={14} /></button>
              <button className="zoom" title="Show the whole image" onClick={() => move(() => WHOLE)}>{Math.round(camera.z * 100)}%</button>
              <button className="icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.4)}><Plus size={14} /></button>
              <span className="rule" />
            </>
          )}
          <button className="tool" onClick={onLike}><Sparkles size={13} /> More like this one</button>
          <button className="tool" onClick={onPlace}><SquarePlus size={14} /> Add to canvas</button>
          <button className="icon" title="Remove from these results" aria-label="Remove from these results" onClick={onRemove}><Trash2 size={14} /></button>
        </div>
      </div>
    </dialog>
  )
}
