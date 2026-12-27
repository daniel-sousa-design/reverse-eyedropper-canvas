import { useEffect, useRef, useState, type PointerEvent as PE } from 'react'
import { ChevronDown, Maximize2, Minus, Pipette, Plus, RefreshCw, X, ArrowUpRight, Check } from 'lucide-react'
import { colorName, hexToRgb, hsvToRgb, inkOn, normalizeHex, rgbToHex, rgbToHsv, type HSV } from '../lib/color'
import { CHIPS, SOURCES, channelSlug } from '../lib/sources'
import { googleSearch, pinterestSearch } from '../lib/paste'
import type { PickerState, Rect, SourceId } from '../lib/types'

type Props = {
  state: PickerState
  available: SourceId[]
  busy: boolean
  minimized: boolean
  rect: Rect
  onChange: (p: Partial<PickerState>) => void
  /** The color or the words are settled, so it's time to search. */
  onSettle: () => void
  onMove: (x: number, y: number) => void
  onLift: () => void
  onLand: () => void
  onMinimize: (m: boolean) => void
  onSize: (w: number, h: number) => void
}

/** Follows the pointer from press to release, also outside the element. */
function track(e: PE, move: (e: PointerEvent) => void, up?: () => void) {
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  const end = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', end)
    el.removeEventListener('pointercancel', end)
    up?.()
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}

const within = (n: number) => Math.min(1, Math.max(0, n))

export function Picker(p: Props) {
  const { state, minimized } = p
  const root = useRef<HTMLDivElement>(null)
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(hexToRgb(state.hex)))
  const [draft, setDraft] = useState(state.hex.slice(1))
  const [menu, setMenu] = useState(false)
  const [word, setWord] = useState('')
  const [channel, setChannel] = useState('')
  const [channelError, setChannelError] = useState('')
  const shown = useRef(state.hex)

  // A color that arrives from outside, such as undo or the screen eyedropper.
  useEffect(() => {
    setDraft(state.hex.slice(1))
    if (shown.current !== state.hex) {
      shown.current = state.hex
      setHsv((old) => {
        const next = rgbToHsv(hexToRgb(state.hex))
        return next.s && next.v ? next : { ...next, h: old.h }
      })
    }
  }, [state.hex])

  const { onSize } = p
  useEffect(() => {
    const el = root.current!
    const seen = new ResizeObserver(() => onSize(el.offsetWidth, el.offsetHeight))
    seen.observe(el)
    return () => seen.disconnect()
  }, [onSize])

  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => !(e.target as Element).closest('.sources') && setMenu(false)
    addEventListener('pointerdown', close, true)
    return () => removeEventListener('pointerdown', close, true)
  }, [menu])

  const setColor = (next: HSV) => {
    setHsv(next)
    const hex = rgbToHex(hsvToRgb(next))
    shown.current = hex
    p.onChange({ hex })
  }
  const takeHex = (hex: string) => {
    p.onChange({ hex })
    p.onSettle()
  }

  const onPad = (e: PE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const at = (x: number, y: number) => setColor({ h: hsv.h, s: within((x - r.left) / r.width), v: 1 - within((y - r.top) / r.height) })
    at(e.clientX, e.clientY)
    track(e, (m) => at(m.clientX, m.clientY), p.onSettle)
  }
  const onHue = (e: PE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const at = (x: number) => setColor({ ...hsv, h: within((x - r.left) / r.width) * 359.99 })
    at(e.clientX)
    track(e, (m) => at(m.clientX), p.onSettle)
  }
  const onKeys = (e: React.KeyboardEvent, kind: 'pad' | 'hue') => {
    const step = e.shiftKey ? 0.1 : 0.01
    const x = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
    const y = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0
    if (!x && !y) return
    e.preventDefault()
    e.stopPropagation()
    setColor(kind === 'hue' ? { ...hsv, h: (hsv.h + (x || y) * 360 + 360) % 360 } : { ...hsv, s: within(hsv.s + x), v: within(hsv.v + y) })
  }

  const onDrag = (e: PE<HTMLElement>) => {
    if ((e.target as Element).closest('button, input')) return
    e.preventDefault()
    const dx = e.clientX - p.rect.x
    const dy = e.clientY - p.rect.y
    let moved = false
    track(
      e,
      (m) => {
        if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return
        if (!moved) p.onLift()
        moved = true
        p.onMove(m.clientX - dx, m.clientY - dy)
      },
      () => moved && p.onLand(),
    )
  }

  const pickFromScreen = async () => {
    try {
      const { sRGBHex } = await new (window as any).EyeDropper().open()
      const hex = normalizeHex(sRGBHex)
      if (hex) takeHex(hex)
    } catch {
      // Esc closes the screen eyedropper without a color.
    }
  }

  const all = state.sources === 'all'
  const isOn = (id: SourceId) => all || state.sources.includes(id)
  const chooseSources = (sources: PickerState['sources']) => {
    p.onChange({ sources })
    p.onSettle()
  }
  const toggle = (id: SourceId) => {
    const on = p.available.filter((s) => (s === id ? !isOn(s) : isOn(s)))
    if (on.length) chooseSources(on.length === p.available.length ? 'all' : on)
  }
  const only = (id: SourceId) => chooseSources([id])
  const picked = p.available.filter(isOn)
  const label = all ? 'All sources' : picked.length === 1 ? SOURCES.find((s) => s.id === picked[0])!.name : `${picked.length} sources`

  const toggleChip = (c: string) => {
    p.onChange({ chips: state.chips.includes(c) ? state.chips.filter((x) => x !== c) : [...state.chips, c] })
    p.onSettle()
  }
  const addWord = () => {
    const w = word.trim().slice(0, 60)
    setWord('')
    if (!w || state.words.includes(w)) return
    if (CHIPS.includes(w.toLowerCase())) return state.chips.includes(w.toLowerCase()) ? undefined : toggleChip(w.toLowerCase())
    p.onChange({ words: [...state.words, w] })
    p.onSettle()
  }
  const addChannel = () => {
    const slug = channelSlug(channel)
    if (!slug) return setChannelError('Paste a channel link, like are.na/name/channel')
    setChannel('')
    setChannelError('')
    if (state.channels.includes(slug)) return
    p.onChange({ channels: [...state.channels, slug] })
    p.onSettle()
  }

  const terms = [...state.chips, ...state.words]
  const phrase = [colorName(state.hex), ...terms].join(' ')
  const hexField = (
    <label className="hex">
      <span className="swatch" style={{ background: state.hex }} />
      <span className="hash">#</span>
      <input
        aria-label="Color code"
        value={draft}
        spellCheck={false}
        maxLength={7}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setDraft(e.target.value.replace('#', ''))
          const full = e.target.value.replace('#', '')
          if (full.length === 6 && normalizeHex(full)) takeHex(normalizeHex(full)!)
        }}
        onBlur={() => setDraft(state.hex.slice(1))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          const hex = normalizeHex(draft)
          if (hex) takeHex(hex)
          else setDraft(state.hex.slice(1))
        }}
      />
    </label>
  )
  const hueBar = (
    <div
      className="hue" role="slider" tabIndex={0} aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)}
      onPointerDown={onHue} onKeyDown={(e) => onKeys(e, 'hue')} onKeyUp={(e) => e.key.startsWith('Arrow') && p.onSettle()}
    >
      <i style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }} />
    </div>
  )
  const eyedropper = 'EyeDropper' in window && (
    <button className="icon" title="Pick a color from the screen" aria-label="Pick a color from the screen" onClick={pickFromScreen}>
      <Pipette size={15} />
    </button>
  )
  const place = { transform: `translate(${p.rect.x}px, ${p.rect.y}px)` }

  if (minimized)
    return (
      <div ref={root} className="panel picker bar" style={place} role="dialog" aria-label="Color picker">
        {hexField}
        {hueBar}
        {eyedropper}
        <span className="rule" />
        <button className="icon" title="Show 6 other images" aria-label="Show 6 other images" onClick={p.onSettle}>
          <RefreshCw size={15} className={p.busy ? 'spin' : ''} />
        </button>
        <button className="icon" title="Open the picker" aria-label="Open the picker" onClick={() => p.onMinimize(false)}>
          <Maximize2 size={15} />
        </button>
      </div>
    )

  return (
    <div ref={root} className="panel picker" style={place} role="dialog" aria-label="Color picker">
      <header onPointerDown={onDrag}>
        <span>Color</span>
        <button className="icon" title="Minimize" aria-label="Minimize" onClick={() => p.onMinimize(true)}>
          <Minus size={15} />
        </button>
      </header>
      <div
        className="pad" role="slider" tabIndex={0} aria-label="Saturation and brightness" aria-valuenow={Math.round(hsv.v * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
        onPointerDown={onPad} onKeyDown={(e) => onKeys(e, 'pad')} onKeyUp={(e) => e.key.startsWith('Arrow') && p.onSettle()}
      >
        <i style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: state.hex }} />
      </div>
      <div className="pad-x">{hueBar}</div>
      <div className="row pad-x">
        {hexField}
        {eyedropper}
      </div>

      <section>
        <div className="sources">
          <button className="select" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {label}
            <ChevronDown size={13} />
          </button>
          {menu && (
            <div className="menu">
              <button className="opt" role="menuitemcheckbox" aria-checked={all} onClick={() => chooseSources('all')}>
                <Check size={13} style={{ opacity: all ? 1 : 0 }} /> All sources
              </button>
              <hr />
              {SOURCES.filter((s) => p.available.includes(s.id)).map((s) => (
                <div className="opt-row" key={s.id}>
                  <button className="opt" role="menuitemcheckbox" aria-checked={isOn(s.id)} onClick={() => toggle(s.id)}>
                    <Check size={13} style={{ opacity: isOn(s.id) ? 1 : 0 }} /> {s.name}
                  </button>
                  <button className="only" onClick={() => only(s.id)}>Only</button>
                </div>
              ))}
              {isOn('arena') && (
                <>
                  <hr />
                  <div className="channels">
                    <span>Your Are.na channels</span>
                    {state.channels.map((c) => (
                      <button key={c} className="chip on" title="Remove" onClick={() => p.onChange({ channels: state.channels.filter((x) => x !== c) })}>
                        {c.replace(/-[a-z0-9_]{9,}$/, '').replaceAll('-', ' ')} <X size={11} />
                      </button>
                    ))}
                    <div className="add">
                      <input
                        value={channel} placeholder="Paste a public channel link" aria-label="Are.na channel link"
                        onChange={(e) => setChannel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addChannel()}
                      />
                      <button className="icon" aria-label="Add channel" onClick={addChannel}><Plus size={14} /></button>
                    </div>
                    {channelError && <em>{channelError}</em>}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="chips">
          {CHIPS.map((c) => (
            <button key={c} className={`chip ${state.chips.includes(c) ? 'on' : ''}`} aria-pressed={state.chips.includes(c)} onClick={() => toggleChip(c)}>
              {c}
            </button>
          ))}
          {state.words.map((w) => (
            <button
              key={w} className="chip on" title="Remove"
              onClick={() => {
                p.onChange({ words: state.words.filter((x) => x !== w) })
                p.onSettle()
              }}
            >
              {w} <X size={11} />
            </button>
          ))}
        </div>
        <div className="add">
          <input
            value={word} placeholder="Add your own words" aria-label="Add your own words"
            onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addWord()}
          />
          <button className="icon" aria-label="Add words" onClick={addWord}><Plus size={14} /></button>
        </div>
      </section>

      <footer>
        <button className="go" style={{ background: state.hex, color: inkOn(state.hex) }} onClick={p.onSettle}>
          <RefreshCw size={13} className={p.busy ? 'spin' : ''} /> Show 6 images
        </button>
        <div className="outside">
          <a href={pinterestSearch(phrase)} target="_blank" rel="noreferrer" title={`Search Pinterest for “${phrase}”, then paste a pin link here`}>
            Pinterest <ArrowUpRight size={12} />
          </a>
          <a href={googleSearch(phrase)} target="_blank" rel="noreferrer" title={`Search Google Images for “${phrase}”, then paste an image link here`}>
            Google Images <ArrowUpRight size={12} />
          </a>
        </div>
      </footer>
    </div>
  )
}
