import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as PE } from 'react'
import { Grip, House, Minus, Plus } from 'lucide-react'
import { Canvas } from './Canvas'
import { AddLink } from './AddLink'
import { LinkCard } from './LinkCard'
import { Bar, type Open } from './Bar'
import { Minimap } from './Minimap'
import { Results, fitIn } from './Results'
import { Viewer } from './Viewer'
import { archIn, clampCamera, fit, freeSpot, inside, limitsFor, overlaps, toWorld, zoomAt } from '../lib/geometry'
import { LINK_SIZE, PIN_SIZE, linkTitle, readPasted } from '../lib/paste'
import { findImages, type Match } from '../lib/search'
import { SOURCES, availableSources, sourceName } from '../lib/sources'
import { loadCamera, loadGrid, saveCamera, saveGrid, type ProjectStore } from '../lib/store'
import type { Camera, Found, Item, PickerState, Project, SourceId } from '../lib/types'

const EMPTY: (Match | null)[] = Array(6).fill(null)
const TOP = 64
/** The longest side of an image on screen when it lands on the canvas. */
const PLACED = 260
const isTyping = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('input, textarea')

type Props = { project: Project; store: ProjectStore; onHome: () => void; toast: (text: string) => void }
type Carry = { match: Match; w: number; h: number }

export function ProjectView({ project, store, onHome, toast }: Props) {
  const [name, setName] = useState(project.name)
  const [items, setItems] = useState(project.items)
  const [picker, setPicker] = useState(project.picker)
  const [selected, setSelected] = useState(new Set<string>())
  const [view, setView] = useState({ w: innerWidth, h: innerHeight })
  const [limits] = useState(() => limitsFor(project.items))
  const [aim, setAim] = useState<Camera>(() => loadCamera(project.id) ?? fit(project.items, innerWidth, innerHeight))
  const camera = useMemo(() => clampCamera(aim, limits, view), [aim, limits, view])
  const setCamera = useCallback((next: Camera | ((c: Camera) => Camera)) => {
    setAim((c) => clampCamera(typeof next === 'function' ? next(clampCamera(c, limits, view)) : next, limits, view))
  }, [limits, view])
  const [saved, setSaved] = useState<'saved' | 'saving' | 'failed'>('saved')

  // Undo and redo cover everything on the canvas.
  const past = useRef<Item[][]>([])
  const future = useRef<Item[][]>([])
  const now = useRef(items)
  now.current = items
  const commit = useCallback((next: Item[]) => {
    past.current = [...past.current.slice(-99), now.current]
    future.current = []
    setItems(next)
  }, [])
  const travel = (from: typeof past, to: typeof past) => {
    const next = from.current.pop()
    if (!next) return
    to.current.push(now.current)
    setItems(next)
    setSelected((s) => new Set([...s].filter((id) => next.some((i) => i.id === id))))
  }

  // Saving: shortly after each change, and right away when leaving.
  const pending = useRef<Project | null>(null)
  const timer = useRef(0)
  const first = useRef(true)
  const save = useCallback(async () => {
    clearTimeout(timer.current)
    const p = pending.current
    if (!p) return
    pending.current = null
    try {
      await store.put(p)
      if (!pending.current) setSaved('saved')
    } catch (e) {
      console.error(e)
      pending.current ??= p
      setSaved('failed')
      timer.current = window.setTimeout(save, 5000)
    }
  }, [store])
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    pending.current = { ...project, name: name.trim() || 'Untitled', items, picker, updatedAt: new Date().toISOString() }
    setSaved('saving')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 600)
  }, [name, items, picker, project, save])
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && save()
    const leave = (e: BeforeUnloadEvent) => {
      if (!pending.current) return
      save()
      if (store.where === 'account') e.preventDefault()
    }
    document.addEventListener('visibilitychange', hide)
    addEventListener('beforeunload', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      removeEventListener('beforeunload', leave)
      save()
    }
  }, [save, store])
  useEffect(() => {
    const t = setTimeout(() => saveCamera(project.id, camera), 300)
    return () => clearTimeout(t)
  }, [camera, project.id])

  useEffect(() => {
    const size = () => setView({ w: innerWidth, h: innerHeight })
    addEventListener('resize', size)
    return () => removeEventListener('resize', size)
  }, [])

  // The bar at the bottom, and the space it leaves for images.
  const [open, setOpen] = useState<Open>(null)
  const [dock, setDock] = useState(48)
  /** Where a right-click asked to add an image. */
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null)
  /** The project was closed, so a link that is still loading has nowhere to go. */
  const left = useRef(false)
  const narrow = view.w < 780
  const [grid, setGrid] = useState(loadGrid)
  useEffect(() => saveGrid(grid), [grid])

  // Searching.
  const [available, setAvailable] = useState<SourceId[]>(SOURCES.filter((s) => !s.needsKey).map((s) => s.id))
  useEffect(() => void availableSources().then(setAvailable), [])
  const [matches, setMatches] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [started, setStarted] = useState(false)
  const [carry, setCarry] = useState<Carry | null>(null)
  /** Lets go of the image being dragged, without placing it. */
  const drop = useRef<(() => void) | null>(null)
  const [viewing, setViewing] = useState<{ match: Match; from: DOMRect } | null>(null)
  const running = useRef<AbortController | null>(null)
  const wait = useRef(0)
  const seen = useRef(new Map<string, Set<string>>())
  const dismissed = useRef(new Set<string>())
  const latest = useRef({ picker, available, matches, camera })
  latest.current = { picker, available, matches, camera }

  const stop = useCallback(() => {
    clearTimeout(wait.current)
    running.current?.abort()
    running.current = null
    setBusy(false)
  }, [])
  useEffect(() => stop, [stop])

  const search = useCallback(
    async (like?: Found, keep?: Match) => {
      stop()
      const { picker, available } = latest.current
      const ctl = new AbortController()
      running.current = ctl
      const kept = EMPTY.map((_, i) => (keep && latest.current.matches[i]?.id === keep.id ? keep : null))
      let slotsNow = kept
      drop.current?.()
      setMatches(kept)
      setBusy(true)
      setStarted(true)
      const key = JSON.stringify([like?.id, picker.hex, picker.chips, picker.words])
      const before = seen.current.get(key) ?? new Set<string>()
      seen.current.set(key, before)
      const skip = () => new Set([...before, ...dismissed.current, ...now.current.flatMap((i) => i.foundId ?? []), ...(keep ? [keep.id] : [])])
      // Images already on screen stay put while better guesses fill the free places.
      const fill = (list: Match[], sure: boolean) => {
        const next = [...slotsNow]
        for (const m of list) {
          const free = next.indexOf(null)
          if (free < 0) break
          if (next.some((x) => x?.id === m.id) || (!sure && (like || m.cover < 0.6))) continue
          next[free] = m
        }
        slotsNow = next
        setMatches(next)
      }
      try {
        const run = () =>
          findImages({ picker, available, like, count: 6, skip: skip(), signal: ctl.signal, onProgress: (l) => !ctl.signal.aborted && fill(l, false) })
        let { matches: found, errors } = await run()
        if (!found.length && before.size) {
          before.clear()
          ;({ matches: found, errors } = await run())
        }
        if (ctl.signal.aborted) return
        fill(found, true)
        slotsNow.forEach((m) => m && before.add(m.id))
        const count = slotsNow.filter(Boolean).length
        const silent = errors.map(sourceName).join(' and ')
        if (count <= (keep ? 1 : 0)) toast(silent ? `${silent} didn’t answer. Try again in a minute.` : picker.words.length ? 'Nothing in this color has every keyword. Try removing one or changing the color.' : 'Nothing close to this color. Try other tags or sources.')
        else if (silent && count < 6) toast(`${silent} didn’t answer, so there are fewer images.`)
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          console.error(e)
          toast('The search stopped unexpectedly. Try again.')
        }
      } finally {
        if (running.current === ctl) {
          running.current = null
          setBusy(false)
        }
      }
    },
    [stop, toast],
  )
  const settle = useCallback(() => {
    clearTimeout(wait.current)
    wait.current = window.setTimeout(() => search(), 220)
  }, [search])
  const clear = () => {
    stop()
    setMatches(EMPTY)
    drop.current?.()
  }

  // While searching, the arch holds a place for each image to come. Afterwards it closes up.
  const cards = busy ? matches : matches.filter(Boolean)
  const count = cards.length
  const row = matches.filter((m) => m !== null)
  const places = useMemo(() => archIn(count, view, TOP, view.h - dock - 34), [count, view, dock])

  // Dragging a card onto the canvas.
  const pointer = useRef({ x: innerWidth / 2, y: innerHeight / 2 })
  const ghost = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY }
      if (ghost.current) ghost.current.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`
    }
    addEventListener('pointermove', move)
    addEventListener('pointerdown', move, true)
    return () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerdown', move, true)
      drop.current?.()
    }
  }, [])

  /** The visible part of the canvas above the bar, and the middle of it. */
  const room = useRef({ x: 0, y: 0, w: 0, h: 0 })
  room.current = { x: 12, y: TOP, w: view.w - 24, h: (places[0] && count ? Math.min(...places.map((p) => p.y)) : view.h - dock - 14) - TOP - 24 }
  /** Puts something in the middle of the screen, or beside what is already there. */
  const settleIn = useCallback((size: { w: number; h: number }, camera: Camera) => {
    const r = room.current
    const from = toWorld(camera, r.x, r.y)
    const seen = { ...from, w: r.w / camera.z, h: r.h / camera.z }
    const near = now.current.filter((i) => overlaps(i, seen))
    // The gap leaves room for a caption.
    return freeSpot({ x: seen.x + (seen.w - size.w) / 2, y: seen.y + (seen.h - size.h) / 2, ...size }, near, seen, 44 / camera.z)
  }, [])

  /** Without a point, it lands in the middle. */
  const place = (m: Match, at?: { x: number; y: number }) => {
    const { camera } = latest.current
    const size = fitIn(m, PLACED, PLACED)
    const w = size.w / camera.z
    const h = size.h / camera.z
    const p = at && toWorld(camera, at.x, at.y)
    const item: Item = {
      id: crypto.randomUUID(), foundId: m.id, kind: m.thumb ? 'image' : 'link', ...(p ? { x: p.x - w / 2, y: p.y - h / 2, w, h } : settleIn({ w, h }, camera)),
      title: m.title, credit: m.credit, pageUrl: m.pageUrl, thumb: m.thumb, full: m.full, source: m.source, hex: latest.current.picker.hex, colors: m.colors,
    }
    commit([...now.current, ...inside([item], limits)])
    setSelected(new Set([item.id]))
    setMatches((l) => l.map((x) => (x?.id === m.id ? null : x)))
  }

  const dragged = useRef(false)
  const grab = (match: Match, e: PE<HTMLElement>) => {
    dragged.current = false
    if (e.button !== 0 || drop.current) return
    const { clientX, clientY, pointerId } = e
    const home = e.currentTarget.getBoundingClientRect()
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId || dragged.current || Math.hypot(m.clientX - clientX, m.clientY - clientY) < 5) return
      dragged.current = true
      setSelected(new Set())
      setOpen(null)
      setCarry({ match, ...fitIn(match, PLACED, PLACED) })
    }
    const end = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', end)
      drop.current = null
      setCarry(null)
    }
    const up = (u: PointerEvent) => {
      if (u.pointerId !== pointerId) return
      end()
      if (!dragged.current) return
      // Dropping it back where it was, or on a panel, changes nothing.
      const { clientX: x, clientY: y } = u
      const back = x > home.left && x < home.right && y > home.top && y < home.bottom
      if (!back && !document.elementFromPoint(x, y)?.closest('.panel')) place(match, { x, y })
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', end)
    drop.current = end
  }
  const dismiss = (m: Match) => {
    dismissed.current.add(m.id)
    setMatches((l) => l.map((x) => (x?.id === m.id ? null : x)))
  }

  /** Adds a link at this point of the screen, or in the middle without one. Returns what's wrong with it, if anything. */
  const addLink = useCallback(
    (raw: string, at?: { x: number; y: number }): string | null => {
      const link = readPasted(raw)
      if (link.kind === 'nothing') return 'That isn’t a link this can add. Copy the full address, starting with https.'
      if (link.kind === 'short-pin') return 'Open that pin first, then copy its full address from the browser.'
      const { camera } = latest.current
      // Taken now, because the canvas may move while the image loads.
      const p = at && toWorld(camera, at.x, at.y)
      const add = (size: { w: number; h: number }, more: Pick<Item, 'kind' | 'title'> & Partial<Item>) => {
        const w = size.w / camera.z
        const h = size.h / camera.z
        const item: Item = { id: crypto.randomUUID(), ...(p ? { x: p.x - w / 2, y: p.y - h / 2, w, h } : settleIn({ w, h }, camera)), credit: '', pageUrl: link.url, thumb: '', full: '', source: 'link', ...more }
        commit([...now.current, ...inside([item], limits)])
        setSelected(new Set([item.id]))
      }
      if (link.kind === 'pin') {
        add({ w: PIN_SIZE.w * 0.75, h: PIN_SIZE.h * 0.75 }, { kind: 'pin', title: 'Pin', source: 'pinterest' })
        return null
      }
      const title = linkTitle(link.url)
      const img = new Image()
      const finish = (found: boolean) => {
        clearTimeout(limit)
        img.onload = img.onerror = null
        if (left.current) return
        if (found) add(fitIn({ w: img.naturalWidth, h: img.naturalHeight }, PLACED, PLACED), { kind: 'image', title, thumb: link.url, full: link.url })
        else add(LINK_SIZE, { kind: 'link', title })
      }
      const limit = window.setTimeout(() => finish(false), 12000)
      // An SVG without a size of its own reports none.
      img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0)
      img.onerror = () => finish(false)
      img.src = link.url
      return null
    },
    [commit, limits, settleIn],
  )
  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])
  const takeLink = useCallback(
    (raw: string) => {
      const problem = addLink(raw, pointer.current)
      // Pasting ordinary text does nothing, as it always has.
      if (problem && /^https?:/.test(raw.trim())) toast(problem)
    },
    [addLink, toast],
  )
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e.target)) return
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text) takeLink(text)
      else if (e.clipboardData?.files.length) toast('Paste a link instead. Projects keep links, not image files.')
    }
    addEventListener('paste', paste)
    return () => removeEventListener('paste', paste)
  }, [takeLink, toast])

  // The right-click form closes with a click elsewhere, or Esc.
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!spot) return
    const away = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && setSpot(null)
    addEventListener('pointerdown', away, true)
    return () => removeEventListener('pointerdown', away, true)
  }, [spot])

  // Not a change the person made, so it isn't an undo step.
  const setPinHeight = useCallback((id: string, h: number) => setItems((l) => l.map((i) => (i.id === id ? { ...i, h } : i))), [])

  const remove = () => {
    if (!selected.size) return
    commit(items.filter((i) => !selected.has(i.id)))
    setSelected(new Set())
  }
  const zoomTo = (z: number) => setCamera((c) => zoomAt(c, view.w / 2, view.h / 2, z))
  const showAll = () => setCamera(fit(items, view.w, view.h))

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && (spot || open === 'link')) {
      setSpot(null)
      return setOpen(null)
    }
    if (isTyping(e.target)) return e.key === 'Escape' ? (e.target as HTMLElement).blur() : undefined
    const cmd = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    const run = (fn: () => void) => {
      e.preventDefault()
      fn()
    }
    if (e.key === 'Escape') return run(() => (carry ? drop.current?.() : open ? setOpen(null) : selected.size ? setSelected(new Set()) : clear()))
    if (e.key === 'Delete' || e.key === 'Backspace') return run(remove)
    if (cmd && key === 'z') return run(() => (e.shiftKey ? travel(future, past) : travel(past, future)))
    if (cmd && key === 'a') return run(() => setSelected(new Set(items.map((i) => i.id))))
    if (cmd && key === 'd')
      return run(() => {
        const copies = inside(items.filter((i) => selected.has(i.id)).map((i) => ({ ...i, id: crypto.randomUUID(), x: i.x + 24, y: i.y + 24 })), limits)
        if (!copies.length) return
        commit([...items, ...copies])
        setSelected(new Set(copies.map((i) => i.id)))
      })
    if (cmd && (key === '=' || key === '+')) return run(() => zoomTo(camera.z * 1.25))
    if (cmd && key === '-') return run(() => zoomTo(camera.z / 1.25))
    if (cmd && key === '0') return run(() => zoomTo(1))
    if (e.shiftKey && e.code === 'Digit1') return run(showAll)
    if (e.key.startsWith('Arrow') && selected.size && !(e.target as Element).closest?.('[role=slider]')) {
      const n = e.shiftKey ? 10 : 1
      const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0
      const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0
      return run(() => {
        const moved = new Map(inside(items.filter((i) => selected.has(i.id)).map((i) => ({ ...i, x: i.x + dx, y: i.y + dy })), limits).map((i) => [i.id, i]))
        commit(items.map((i) => moved.get(i.id) ?? i))
      })
    }
  }
  const keyRef = useRef(onKey)
  keyRef.current = onKey
  useEffect(() => {
    const k = (e: KeyboardEvent) => keyRef.current(e)
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  const status = saved === 'saving' ? 'Saving…' : saved === 'failed' ? 'Not saved, trying again' : store.where === 'account' ? 'Saved to your account' : 'Saved in this browser'

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        pointer.current = { x: e.clientX, y: e.clientY }
        takeLink(e.dataTransfer.getData('text/uri-list').split('\n')[0] || e.dataTransfer.getData('text/plain'))
      }}
    >
      <Canvas
        items={items} selected={selected} camera={camera} limits={limits} carrying={!!carry} grid={grid}
        onCamera={setCamera} onSelect={setSelected} onCommit={commit} onTap={() => setOpen(null)}
        onMenu={(x, y) => {
          setOpen(null)
          setSpot({ x, y })
        }}
        onDelete={remove} onPinHeight={setPinHeight}
        onLike={(i) => search({ ...i, id: i.foundId ?? i.id, source: i.source as SourceId })}
      >
        <Results
          places={places} matches={cards} hex={picker.hex} carrying={carry?.match.id} onGrab={grab}
          onOpen={(match, from) => {
            if (dragged.current) return
            if (match.thumb) setViewing({ match, from })
            else window.open(match.pageUrl, '_blank', 'noreferrer')
          }}
          onLike={(m) => search(m, m)} onPlace={(m) => place(m)} onRemove={dismiss}
        />
        {!started && !items.length && <p className="hint">Pick a color below to see six images that match it.</p>}
        <Bar
          state={picker} available={available} busy={busy} showing={busy || matches.some(Boolean)} open={open} onOpen={setOpen}
          onChange={(c: Partial<PickerState>) => setPicker((s) => ({ ...s, ...c }))} onSettle={settle} onClear={clear} onHeight={setDock}
          onAddLink={(link) => {
            const problem = addLink(link)
            if (!problem) setOpen(null)
            return problem
          }}
        />
        {spot && (
          <div
            ref={menu} className="panel pop spot-menu" role="dialog" aria-label="Add an image from a link" key={`${spot.x} ${spot.y}`}
            style={{ left: Math.max(12, Math.min(spot.x, view.w - 312)), top: Math.max(12, Math.min(spot.y, view.h - 144)) }}
          >
            <AddLink
              onAdd={(link) => {
                const problem = addLink(link, spot)
                if (!problem) setSpot(null)
                return problem
              }}
            />
          </div>
        )}
        {carry && (
          <div ref={ghost} className="ghost" style={{ width: carry.w, height: carry.h, transform: `translate(${pointer.current.x}px, ${pointer.current.y}px) translate(-50%, -50%)` }}>
            {carry.match.thumb ? <img src={carry.match.thumb} crossOrigin="anonymous" alt="" /> : <LinkCard {...carry.match} w={carry.w} h={carry.h} />}
          </div>
        )}
      </Canvas>
      {viewing && row.length > 0 && (
        <Viewer
          matches={row} match={viewing.match} onShow={(match) => setViewing((v) => v && { ...v, match })} hex={picker.hex} view={view} from={viewing.from} onClose={() => setViewing(null)}
          onLike={() => {
            setViewing(null)
            search(viewing.match, viewing.match)
          }}
          onPlace={() => {
            setViewing(null)
            place(viewing.match)
          }}
          onRemove={() => {
            const i = row.findIndex((m) => m.id === viewing.match.id)
            const next = row[i + 1] ?? row[i - 1]
            setViewing(next ? { ...viewing, match: next } : null)
            dismiss(viewing.match)
          }}
        />
      )}

      {/* On a narrow screen the map sits above the bar and leaves while images or a panel need the room. */}
      {!(narrow && (open || busy || matches.some(Boolean))) && (
        <Minimap
          items={items} camera={camera} view={view} limits={limits} bottom={narrow ? dock + 24 : 14}
          onMove={(x, y) => setCamera((c) => ({ ...c, x: view.w / 2 - x * c.z, y: view.h / 2 - y * c.z }))}
        />
      )}

      <div className="panel top left">
        <button className="icon" title="All projects" aria-label="All projects" onClick={() => save().then(onHome)}><House size={15} /></button>
        <span className="rule" />
        <input
          className="title" aria-label="Project name" value={name} maxLength={200} size={Math.min(32, Math.max(8, name.length))}
          onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={() => !name.trim() && setName('Untitled')}
        />
        <small className={saved}>{status}</small>
      </div>
      <div className="panel top right">
        <button className={`icon ${grid ? 'lit' : ''}`} title={grid ? 'Hide the dotted grid' : 'Show the dotted grid'} aria-label="Dotted grid" aria-pressed={grid} onClick={() => setGrid(!grid)}>
          <Grip size={15} />
        </button>
        <span className="rule" />
        <button className="icon" aria-label="Zoom out" onClick={() => zoomTo(camera.z / 1.25)}><Minus size={14} /></button>
        <button className="zoom" title="Show everything (Shift 1)" onClick={showAll}>{Math.round(camera.z * 100)}%</button>
        <button className="icon" aria-label="Zoom in" onClick={() => zoomTo(camera.z * 1.25)}><Plus size={14} /></button>
      </div>
    </div>
  )
}
