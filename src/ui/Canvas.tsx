import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as PE, type ReactNode } from 'react'
import { ArrowUpRight, Sparkles, Trash2 } from 'lucide-react'
import { bounds, gridStep, inside, overlaps, resize, toWorld, zoomAt, type Corner } from '../lib/geometry'
import { sourceName } from '../lib/sources'
import { LINK_SIZE, PIN_SIZE, linkSite, pinFrame } from '../lib/paste'
import type { Camera, Item, Rect } from '../lib/types'

type Props = {
  items: Item[]
  selected: Set<string>
  camera: Camera
  /** The edges of the canvas. */
  limits: Rect
  /** An image is being dragged in from the results. */
  carrying: boolean
  grid: boolean
  /** A click on the empty canvas. */
  onTap: () => void
  /** A right-click on the empty canvas. */
  onMenu: (x: number, y: number) => void
  onCamera: (update: (c: Camera) => Camera) => void
  onSelect: (ids: Set<string>) => void
  onCommit: (items: Item[]) => void
  onLike: (i: Item) => void
  onDelete: () => void
  onPinHeight: (id: string, h: number) => void
  children?: ReactNode
}

function Picture({ item, zoom }: { item: Item; zoom: number }) {
  const [broken, setBroken] = useState(false)
  const [sharp, setSharp] = useState(false)
  // Load the larger version only once the small one would look soft.
  const wantsSharp = item.full !== item.thumb && item.w * zoom * devicePixelRatio > 460
  useEffect(() => {
    if (!wantsSharp || sharp) return
    const img = new Image()
    img.onload = () => setSharp(true)
    img.src = item.full
    return () => {
      img.onload = null
    }
  }, [wantsSharp, sharp, item.full])
  if (broken) return <div className="gone">This image is no longer at its source</div>
  return <img src={sharp ? item.full : item.thumb} alt={item.title} draggable={false} onError={() => setBroken(true)} />
}

function Pin({ item, onHeight }: { item: Item; onHeight: (id: string, h: number) => void }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const { id, w, h } = item
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return
      const height = Number(e.data?.pinHeight)
      // Until the widget has loaded it is only as tall as an empty line.
      if (height > 100 && height < 3000 && Math.abs((height * w) / PIN_SIZE.w - h) > 1) onHeight(id, (height * w) / PIN_SIZE.w)
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  }, [id, w, h, onHeight])
  const doc = useMemo(() => pinFrame(item), [item.pageUrl])
  return (
    <iframe
      ref={ref} srcDoc={doc} title={item.title} tabIndex={-1} scrolling="no" sandbox="allow-scripts"
      style={{ height: (h * PIN_SIZE.w) / w, transform: `scale(${w / PIN_SIZE.w})` }}
    />
  )
}

/** Stands in for a picture that can only be seen on its own site. */
function LinkCard({ item }: { item: Item }) {
  return (
    <div className="link-card" style={{ width: LINK_SIZE.w, height: (item.h * LINK_SIZE.w) / item.w, transform: `scale(${item.w / LINK_SIZE.w})` }}>
      <strong>{item.title}</strong>
      <span>{linkSite(item.pageUrl)} <ArrowUpRight size={13} /></span>
    </div>
  )
}

export function Canvas(p: Props) {
  const { items, camera, limits, selected, carrying, onCamera } = p
  const root = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Item[] | null>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const stopGesture = useRef<(() => void) | null>(null)
  const shown = draft ?? items

  useEffect(() => {
    const typing = (e: KeyboardEvent) => (e.target as Element).closest?.('input, textarea, button, a, [role=slider]')
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !typing(e)) {
        e.preventDefault()
        setSpace(true)
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false)
    const blur = () => setSpace(false)
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', blur)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', blur)
    }
  }, [])

  // Scrolling zooms towards the cursor. It needs a non-passive listener.
  useEffect(() => {
    const el = root.current!
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.pop')) return
      e.preventDefault()
      const delta = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1)
      // A pinch on a trackpad arrives as many small steps with Ctrl held.
      const speed = e.ctrlKey ? 0.01 : 0.002
      onCamera((c) => zoomAt(c, e.clientX, e.clientY, c.z * Math.exp(-Math.max(-120, Math.min(120, delta)) * speed)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [onCamera])

  /** Runs one press-move-release, and can be cut short by a second finger. */
  const gesture = useCallback((e: PE, move: (dx: number, dy: number, e: PointerEvent) => void, end: (moved: boolean) => void) => {
    let moved = false
    const { clientX, clientY, pointerId } = e
    const onMove = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return
      if (!moved && Math.hypot(m.clientX - clientX, m.clientY - clientY) < 3) return
      moved = true
      move(m.clientX - clientX, m.clientY - clientY, m)
    }
    const finish = () => {
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerup', onUp)
      removeEventListener('pointercancel', onUp)
      stopGesture.current = null
    }
    const onUp = (u: PointerEvent) => {
      if (u.pointerId !== pointerId) return
      finish()
      end(moved)
    }
    addEventListener('pointermove', onMove)
    addEventListener('pointerup', onUp)
    addEventListener('pointercancel', onUp)
    stopGesture.current = finish
  }, [])

  const pan = (e: PE, onTap?: () => void) => {
    const from = camera
    setPanning(true)
    gesture(
      e,
      (dx, dy) => onCamera(() => ({ ...from, x: from.x + dx, y: from.y + dy })),
      (moved) => {
        setPanning(false)
        if (!moved) onTap?.()
      },
    )
  }

  const pinch = () => {
    stopGesture.current?.()
    setDraft(null)
    setMarquee(null)
    setPanning(false)
    const read = () => {
      const [a, b] = [...touches.current.values()]
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    let last = read()
    const move = (e: PointerEvent) => {
      if (!touches.current.has(e.pointerId) || touches.current.size < 2) return
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const now = read()
      const { x, y, d } = last
      onCamera((c) => zoomAt({ ...c, x: c.x + now.x - x, y: c.y + now.y - y }, now.x, now.y, (c.z * now.d) / d))
      last = now
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  const onBackground = (e: PE) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    if (e.button === 1 || space) return pan(e)
    // On a Mac, a click with Ctrl held is a right-click.
    if (e.button !== 0 || e.ctrlKey) return
    const { clientX: x0, clientY: y0 } = e
    if (!e.shiftKey)
      return pan(e, () => {
        p.onSelect(new Set())
        p.onTap()
      })
    const before = selected
    gesture(
      e,
      (dx, dy) => {
        const box = { x: Math.min(x0, x0 + dx), y: Math.min(y0, y0 + dy), w: Math.abs(dx), h: Math.abs(dy) }
        setMarquee(box)
        const world = { ...toWorld(camera, box.x, box.y), w: box.w / camera.z, h: box.h / camera.z }
        p.onSelect(new Set([...before, ...items.filter((i) => overlaps(i, world)).map((i) => i.id)]))
      },
      () => setMarquee(null),
    )
  }

  const onItem = (e: PE, item: Item) => {
    if (e.button !== 0 || space) return
    e.stopPropagation()
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const was = selected.has(item.id)
    let ids = selected
    if (e.shiftKey) ids = new Set(was ? [...selected].filter((i) => i !== item.id) : [...selected, item.id])
    else if (!was) ids = new Set([item.id])
    p.onSelect(ids)
    if (!ids.has(item.id)) return
    let next = items
    gesture(
      e,
      (dx, dy) => {
        const moved = inside(items.filter((i) => ids.has(i.id)).map((i) => ({ ...i, x: i.x + dx / camera.z, y: i.y + dy / camera.z })), limits)
        const byId = new Map(moved.map((i) => [i.id, i]))
        next = items.map((i) => byId.get(i.id) ?? i)
        setDraft(next)
      },
      (moved) => {
        setDraft(null)
        if (moved) p.onCommit(next)
        else if (was && !e.shiftKey) p.onSelect(new Set([item.id]))
      },
    )
  }

  const onHandle = (e: PE, corner: Corner) => {
    if (e.button !== 0) return
    e.stopPropagation()
    let next = items
    const chosen = items.filter((i) => selected.has(i.id))
    gesture(
      e,
      (dx, dy) => {
        const sized = new Map(resize(chosen, corner, dx / camera.z, dy / camera.z, limits).map((i) => [i.id, i]))
        next = items.map((i) => sized.get(i.id) ?? i)
        setDraft(next)
      },
      (moved) => {
        setDraft(null)
        if (moved) p.onCommit(next)
      },
    )
  }

  const chosen = shown.filter((i) => selected.has(i.id))
  const box = bounds(chosen)
  // Only the part of the canvas that is on screen gets drawn.
  const sheet = { left: Math.max(0, limits.x * camera.z + camera.x), top: Math.max(0, limits.y * camera.z + camera.y) }
  const step = gridStep(camera.z)
  const sheetStyle = {
    ...sheet,
    right: `max(0px, calc(100% - ${(limits.x + limits.w) * camera.z + camera.x}px))`,
    bottom: `max(0px, calc(100% - ${(limits.y + limits.h) * camera.z + camera.y}px))`,
    ...(p.grid ? { backgroundSize: `${step}px ${step}px`, backgroundPosition: `${camera.x - sheet.left}px ${camera.y - sheet.top}px` } : {}),
  }
  const only = chosen.length === 1 ? chosen[0] : null
  const toolbarTop = box ? box.y * camera.z + camera.y - 46 : 0

  return (
    <div
      ref={root}
      className={`canvas ${carrying ? 'carrying' : ''} ${space ? 'grab' : ''} ${panning ? 'grabbing' : ''}`}
      onPointerDownCapture={(e) => {
        if (e.pointerType !== 'touch') return
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        const lift = (u: PointerEvent) => {
          if (u.pointerId !== e.pointerId) return
          touches.current.delete(e.pointerId)
          removeEventListener('pointerup', lift)
          removeEventListener('pointercancel', lift)
        }
        addEventListener('pointerup', lift)
        addEventListener('pointercancel', lift)
        if (touches.current.size === 2) {
          e.stopPropagation()
          pinch()
        }
      }}
    >
      <div
        className="surface" onPointerDown={onBackground}
        onContextMenu={(e) => {
          // On an image, the browser's own menu can still copy or save it.
          if ((e.target as Element).closest('.item')) return
          e.preventDefault()
          // A long press on a touch screen lands here too, in the middle of a drag.
          if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') p.onMenu(e.clientX, e.clientY)
        }}
      >
        <div className={`sheet ${p.grid ? 'dots' : ''}`} style={sheetStyle} />
        <div className="world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}>
          {shown.map((i) => (
            <div key={i.id} className={`item ${i.kind}`} style={{ left: i.x, top: i.y, width: i.w, height: i.h }} onPointerDown={(e) => onItem(e, i)}>
              {i.kind === 'pin' ? (
                <Pin item={i} onHeight={p.onPinHeight} />
              ) : i.kind === 'link' ? (
                <LinkCard item={i} />
              ) : (
                <Picture item={i} zoom={camera.z} />
              )}
              {i.kind !== 'link' && i.w * camera.z > 84 && (
                <div className="caption" style={{ transform: `scale(${1 / camera.z})`, width: i.w * camera.z, marginTop: 6 / camera.z }}>
                  <a href={i.pageUrl} target="_blank" rel="noreferrer" onPointerDown={(e) => !space && e.stopPropagation()} title={`Open on ${sourceName(i.source)}`}>
                    {i.title}
                  </a>
                  <small>
                    {i.hex && <i style={{ background: i.hex }} />}
                    <span>{[i.credit, sourceName(i.source)].filter(Boolean).join(', ')}</span>
                  </small>
                </div>
              )}
            </div>
          ))}
        </div>
        {chosen.map((i) => (
          <div key={i.id} className="outline" style={{ transform: `translate(${i.x * camera.z + camera.x}px, ${i.y * camera.z + camera.y}px)`, width: i.w * camera.z, height: i.h * camera.z }} />
        ))}
        {box && (
          <div className="box" style={{ transform: `translate(${box.x * camera.z + camera.x}px, ${box.y * camera.z + camera.y}px)`, width: box.w * camera.z, height: box.h * camera.z }}>
            {(['nw', 'ne', 'sw', 'se'] as Corner[]).map((c) => (
              <span key={c} className={`handle ${c}`} onPointerDown={(e) => onHandle(e, c)} />
            ))}
          </div>
        )}
        {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      </div>
      {box && !draft && !marquee && !carrying && !panning && (
        <div
          className="panel actions"
          style={{ left: (box.x + box.w / 2) * camera.z + camera.x, top: toolbarTop > 62 ? toolbarTop : Math.min(innerHeight - 100, (box.y + box.h) * camera.z + camera.y + 46) }}
        >
          {only && only.kind === 'image' && only.source !== 'link' && (
            <button onClick={() => p.onLike(only)}><Sparkles size={13} /> More like this one</button>
          )}
          {only && (
            <a href={only.pageUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={14} /> {only.kind === 'link' ? 'Open link' : 'Open source'}</a>
          )}
          <button className="icon" title="Delete" aria-label="Delete" onClick={p.onDelete}><Trash2 size={14} /></button>
        </div>
      )}
      {p.children}
    </div>
  )
}
