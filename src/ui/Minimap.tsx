import { useEffect, useRef, useState, type PointerEvent as PE } from 'react'
import { toWorld } from '../lib/geometry'
import type { Camera, Item, Rect } from '../lib/types'

type Props = {
  items: Item[]
  camera: Camera
  view: { w: number; h: number }
  limits: Rect
  /** Distance from the bottom of the screen. */
  bottom: number
  /** Puts this point of the canvas in the middle of the screen. */
  onMove: (x: number, y: number) => void
}

/** A small map of the whole canvas. It grows while in use, and the frame is what the screen shows. */
export function Minimap({ items, camera, view, limits, bottom, onMove }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [dragging, setDragging] = useState(false)

  // On a touch screen the map stays open until a tap somewhere else.
  useEffect(() => {
    if (!wide) return
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setWide(false)
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [wide])

  const from = toWorld(camera, 0, 0)
  const seen = { x: from.x, y: from.y, w: view.w / camera.z, h: view.h / camera.z }
  const middle = { x: seen.x + seen.w / 2, y: seen.y + seen.h / 2 }
  // The part of the screen that is on the canvas.
  const left = Math.max(seen.x, limits.x)
  const top = Math.max(seen.y, limits.y)
  const frame = {
    x: left, y: top,
    width: Math.max(0, Math.min(seen.x + seen.w, limits.x + limits.w) - left),
    height: Math.max(0, Math.min(seen.y + seen.h, limits.y + limits.h) - top),
  }

  const press = (e: PE<HTMLDivElement>) => {
    if (e.button !== 0) return
    if (!wide && e.pointerType !== 'mouse') return setWide(true)
    const el = e.currentTarget
    const at = (m: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect()
      return { x: limits.x + ((m.clientX - r.left) / r.width) * limits.w, y: limits.y + ((m.clientY - r.top) / r.height) * limits.h }
    }
    const start = at(e)
    const inside = start.x >= frame.x && start.x <= frame.x + frame.width && start.y >= frame.y && start.y <= frame.y + frame.height
    // Pressing the frame drags it from where it was held. Pressing elsewhere brings it there first.
    const hold = inside ? { x: middle.x - start.x, y: middle.y - start.y } : { x: 0, y: 0 }
    const move = (m: { clientX: number; clientY: number }) => {
      const p = at(m)
      onMove(p.x + hold.x, p.y + hold.y)
    }
    if (!inside) move(e)
    el.setPointerCapture(e.pointerId)
    setDragging(true)
    const end = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      setDragging(false)
      if (e.pointerType === 'mouse') setWide(el.matches(':hover'))
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  return (
    <div
      ref={root} className={`panel map ${wide || dragging ? 'wide' : ''} ${dragging ? 'held' : ''}`} style={{ bottom }}
      role="application" tabIndex={0} aria-label="Map of the canvas. Use the arrow keys to move around."
      onPointerEnter={(e) => e.pointerType === 'mouse' && setWide(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setWide(false)}
      onPointerDown={press}
      onKeyDown={(e) => {
        const x = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        const y = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!x && !y) return
        e.preventDefault()
        e.stopPropagation()
        onMove(middle.x + (x * seen.w) / 8, middle.y + (y * seen.h) / 8)
      }}
    >
      <svg viewBox={`${limits.x} ${limits.y} ${limits.w} ${limits.h}`} aria-hidden="true">
        {items.map((i) => (
          <rect key={i.id} className="spot" x={i.x} y={i.y} width={i.w} height={i.h} fill={i.hex ?? '#bdbdbd'} />
        ))}
        <rect className="frame" {...frame} />
      </svg>
    </div>
  )
}
