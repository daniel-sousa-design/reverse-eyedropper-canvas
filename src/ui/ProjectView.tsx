import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Grip, House, Minus, Plus } from 'lucide-react'
import { Canvas } from './Canvas'
import { Bar, type Open } from './Bar'
import { Minimap } from './Minimap'
import { Results, fitIn } from './Results'
import { clampCamera, fit, inside, limitsFor, slotsIn, toWorld, zoomAt } from '../lib/geometry'
import { PIN_SIZE, readPasted } from '../lib/paste'
import { findImages, type Match } from '../lib/search'
import { SOURCES, availableSources, sourceName } from '../lib/sources'
import { loadCamera, loadGrid, saveCamera, saveGrid, type ProjectStore } from '../lib/store'
import type { Camera, Found, Item, PickerState, Project, SourceId } from '../lib/types'

const EMPTY: (Match | null)[] = Array(6).fill(null)
const TOP = 64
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
  const slots = useMemo(() => slotsIn({ x: 14, y: TOP, w: view.w - 28, h: Math.max(240, view.h - TOP - dock - 34) }), [view, dock])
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
  const running = useRef<AbortController | null>(null)
  const wait = useRef(0)
  const seen = useRef(new Map<string, Set<string>>())
  const dismissed = useRef(new Set<string>())
  const latest = useRef({ picker, available, matches })
  latest.current = { picker, available, matches }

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
      setCarry(null)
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
    setCarry(null)
  }

  // Picking up and placing.
  const pointer = useRef({ x: innerWidth / 2, y: innerHeight / 2 })
  const ghost = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY }
      if (ghost.current) ghost.current.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`
    }
    const down = (e: PointerEvent) => {
      move(e)
      // Clicking anything that isn't the canvas or another result lets go of the image.
      if (!(e.target as Element).closest?.('.surface')) setCarry(null)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerdown', down, true)
    return () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerdown', down, true)
    }
  }, [])

  const place = (x: number, y: number) => {
    if (!carry) return
    const { match: m, w, h } = carry
    const p = toWorld(camera, x, y)
    const item: Item = {
      id: crypto.randomUUID(), foundId: m.id, kind: 'image', x: p.x - w / camera.z / 2, y: p.y - h / camera.z / 2, w: w / camera.z, h: h / camera.z,
      title: m.title, credit: m.credit, pageUrl: m.pageUrl, thumb: m.thumb, full: m.full, source: m.source, hex: picker.hex,
    }
    commit([...items, ...inside([item], limits)])
    setSelected(new Set([item.id]))
    setMatches((l) => l.map((x) => (x?.id === m.id ? null : x)))
    setCarry(null)
  }

  const addLink = useCallback(
    (raw: string) => {
      const link = readPasted(raw)
      if (link.kind === 'nothing') return
      if (link.kind === 'short-pin') return toast('Open that pin first, then copy its full address from the browser.')
      const add = (w: number, h: number, more: Partial<Item>) => {
        setCamera((c) => {
          const p = toWorld(c, pointer.current.x, pointer.current.y)
          const item = { id: crypto.randomUUID(), kind: 'image', x: p.x - w / 2, y: p.y - h / 2, w, h, credit: '', pageUrl: link.url, thumb: link.url, full: link.url, source: 'link', ...more } as Item
          queueMicrotask(() => {
            if (now.current.some((i) => i.id === item.id)) return
            commit([...now.current, ...inside([item], limits)])
            setSelected(new Set([item.id]))
          })
          return c
        })
      }
      if (link.kind === 'pin') return add(PIN_SIZE.w * 0.75, PIN_SIZE.h * 0.75, { kind: 'pin', title: 'Pin', thumb: '', full: '', source: 'pinterest' })
      const img = new Image()
      img.onload = () => {
        const s = fitIn({ w: img.naturalWidth, h: img.naturalHeight }, 280, 280)
        add(s.w, s.h, { title: decodeURIComponent(new URL(link.url).pathname.split('/').pop() || 'Image').slice(0, 80) })
      }
      img.onerror = () => toast('That link isn’t an image. Copy the image address instead.')
      img.src = link.url
    },
    [commit, limits, setCamera, toast],
  )
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e.target)) return
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text) addLink(text)
      else if (e.clipboardData?.files.length) toast('Paste a link instead. Projects keep links, not image files.')
    }
    addEventListener('paste', paste)
    return () => removeEventListener('paste', paste)
  }, [addLink, toast])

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
    if (isTyping(e.target)) return e.key === 'Escape' ? (e.target as HTMLElement).blur() : undefined
    const cmd = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    const run = (fn: () => void) => {
      e.preventDefault()
      fn()
    }
    if (e.key === 'Escape') return run(() => (carry ? setCarry(null) : open ? setOpen(null) : selected.size ? setSelected(new Set()) : clear()))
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
        addLink(e.dataTransfer.getData('text/uri-list').split('\n')[0] || e.dataTransfer.getData('text/plain'))
      }}
    >
      <Canvas
        items={items} selected={selected} camera={camera} limits={limits} carrying={!!carry} grid={grid} veiled={!carry && matches.some(Boolean)}
        onCamera={setCamera} onSelect={setSelected} onCommit={commit} onPlace={place} onTap={() => setOpen(null)} onDelete={remove} onPinHeight={setPinHeight}
        onLike={(i) => search({ ...i, id: i.foundId ?? i.id, source: i.source as SourceId })}
      >
        <Results
          slots={slots} matches={matches} busy={busy} hex={picker.hex} carrying={carry?.match.id}
          onPick={(match, s, e) => {
            pointer.current = { x: e.clientX || pointer.current.x, y: e.clientY || pointer.current.y }
            setSelected(new Set())
            setOpen(null)
            setCarry({ match, ...s })
          }}
          onLike={(m) => search(m, m)}
          onDismiss={(m) => {
            dismissed.current.add(m.id)
            setMatches((l) => l.map((x) => (x?.id === m.id ? null : x)))
          }}
        />
        {!started && !items.length && <p className="hint">Pick a color below to see six images that match it.</p>}
        <Bar
          state={picker} available={available} busy={busy} showing={busy || matches.some(Boolean)} open={open} onOpen={setOpen}
          onChange={(c: Partial<PickerState>) => setPicker((s) => ({ ...s, ...c }))} onSettle={settle} onClear={clear} onHeight={setDock}
        />
        {carry && (
          <div ref={ghost} className="ghost" style={{ width: carry.w, height: carry.h, transform: `translate(${pointer.current.x}px, ${pointer.current.y}px) translate(-50%, -50%)` }}>
            <img src={carry.match.thumb} crossOrigin="anonymous" alt="" />
          </div>
        )}
      </Canvas>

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
