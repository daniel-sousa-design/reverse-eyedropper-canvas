import { useEffect, useRef, useState, type PointerEvent as PE } from 'react'
import { ArrowUpRight, Check, Pipette, Plus, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import { colorName, hexToRgb, hsvToRgb, inkOn, normalizeHex, rgbToHex, rgbToHsv, type HSV } from '../lib/color'
import { CHIPS, SOURCES, channelSlug } from '../lib/sources'
import { behanceSearch, flickrSearch, googleSearch, magazineSearches, pinterestSearch } from '../lib/paste'
import type { PickerState, SourceId } from '../lib/types'

export type Open = 'color' | 'filters' | null

type Props = {
  state: PickerState
  available: SourceId[]
  busy: boolean
  /** Whether images are on offer above the bar. */
  showing: boolean
  open: Open
  onOpen: (o: Open) => void
  onChange: (p: Partial<PickerState>) => void
  /** The color or the filters are settled, so it's time to search. */
  onSettle: () => void
  onClear: () => void
  /** Height of the bar with whatever is open above it. */
  onHeight: (h: number) => void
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

export function Bar(p: Props) {
  const { state, open, onHeight } = p
  const root = useRef<HTMLDivElement>(null)
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(hexToRgb(state.hex)))
  const [draft, setDraft] = useState(state.hex.slice(1))
  const [tag, setTag] = useState('')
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

  useEffect(() => {
    const el = root.current!
    const seen = new ResizeObserver(() => onHeight(el.offsetHeight))
    seen.observe(el)
    return () => seen.disconnect()
  }, [onHeight])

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
  const toggleChip = (c: string) => {
    p.onChange({ chips: state.chips.includes(c) ? state.chips.filter((x) => x !== c) : [...state.chips, c] })
    p.onSettle()
  }
  const addTag = () => {
    const t = tag.trim().slice(0, 40)
    setTag('')
    const same = (x: string) => x.toLowerCase() === t.toLowerCase()
    if (!/[\p{L}\p{N}]/u.test(t) || state.chips.some(same)) return
    toggleChip(CHIPS.find(same) ?? t)
  }
  const addWord = () => {
    const w = word.trim().slice(0, 40)
    setWord('')
    if (!/[\p{L}\p{N}]/u.test(w) || state.words.some((x) => x.toLowerCase() === w.toLowerCase())) return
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
  const count = terms.length + (all ? 0 : 1)
  const flip = (o: Open) => p.onOpen(open === o ? null : o)

  return (
    <div ref={root} className="dock">
      {open === 'color' && (
        <div className="panel pop colors" role="dialog" aria-label="Exact color">
          <div
            className="pad" role="slider" tabIndex={0} aria-label="Saturation and brightness" aria-valuenow={Math.round(hsv.v * 100)}
            aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
            style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
            onPointerDown={onPad} onKeyDown={(e) => onKeys(e, 'pad')} onKeyUp={(e) => e.key.startsWith('Arrow') && p.onSettle()}
          >
            <i style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: state.hex }} />
          </div>
        </div>
      )}
      {open === 'filters' && (
        <div className="panel pop filters" role="dialog" aria-label="Filters">
          <section aria-labelledby="sources">
            <header>
              <h2 id="sources">Sources</h2>
              <button className="text" disabled={all} onClick={() => chooseSources('all')}>Use all</button>
            </header>
            {SOURCES.filter((s) => p.available.includes(s.id)).map((s) => (
              <div className="opt-row" key={s.id}>
                <button className="opt" role="checkbox" aria-checked={isOn(s.id)} onClick={() => toggle(s.id)}>
                  <span className="check">{isOn(s.id) && <Check size={11} strokeWidth={3} />}</span> {s.name}
                </button>
                <button className="only" onClick={() => only(s.id)}>Only</button>
              </div>
            ))}
            {isOn('arena') && (
              <div className="channels">
                {state.channels.map((c) => (
                  <button key={c} className="chip on" title="Remove" onClick={() => p.onChange({ channels: state.channels.filter((x) => x !== c) })}>
                    {c.replace(/-[a-z0-9_]{9,}$/, '').replaceAll('-', ' ')} <X size={11} />
                  </button>
                ))}
                <div className="add">
                  <input
                    value={channel} placeholder="Add an Are.na channel link" aria-label="Are.na channel link"
                    onChange={(e) => setChannel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addChannel()}
                  />
                  <button className="icon" aria-label="Add channel" onClick={addChannel}><Plus size={14} /></button>
                </div>
                {channelError && <em>{channelError}</em>}
              </div>
            )}
            <div className="outside">
              <span>Search in a new tab</span>
              <a href={pinterestSearch(phrase)} target="_blank" rel="noreferrer" title={`Search Pinterest for “${phrase}”, then paste a pin link here`}>
                Pinterest <ArrowUpRight size={12} />
              </a>
              <a href={flickrSearch(state.hex, terms.join(' '))} target="_blank" rel="noreferrer" title="Search all of Flickr for this color, then paste an image link here">
                Flickr <ArrowUpRight size={12} />
              </a>
              <a href={googleSearch(phrase)} target="_blank" rel="noreferrer" title={`Search Google Images for “${phrase}”, then paste an image link here`}>
                Google Images <ArrowUpRight size={12} />
              </a>
              <a href={behanceSearch(state.hex, terms.join(' '))} target="_blank" rel="noreferrer" title="Search Behance for this exact color, then paste an image link here">
                Behance <ArrowUpRight size={12} />
              </a>
            </div>
            <div className="outside">
              <span>Design magazines, in a new tab</span>
              {magazineSearches(state.hex, state.chips, state.words).map((m) => (
                <a key={m.name} href={m.url} target="_blank" rel="noreferrer" title={`Search ${m.name}, then paste an image link here`}>
                  {m.name} <ArrowUpRight size={12} />
                </a>
              ))}
            </div>
          </section>
          <section aria-labelledby="tags">
            <header>
              <h2 id="tags">Tags <small>Any of these</small></h2>
              <button
                className="text" disabled={!state.chips.length}
                onClick={() => {
                  p.onChange({ chips: [] })
                  p.onSettle()
                }}
              >
                Clear
              </button>
            </header>
            <div className="chips">
              {CHIPS.map((c) => (
                <button key={c} className={`chip ${state.chips.includes(c) ? 'on' : ''}`} aria-pressed={state.chips.includes(c)} onClick={() => toggleChip(c)}>
                  {c}
                </button>
              ))}
              {state.chips.filter((c) => !CHIPS.includes(c)).map((c) => (
                <button key={c} className="chip on" title="Remove" onClick={() => toggleChip(c)}>
                  {c} <X size={11} />
                </button>
              ))}
            </div>
            <div className="add">
              <input
                value={tag} placeholder="Add your own tag" aria-label="Add your own tag"
                onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTag()}
              />
              <button className="icon" aria-label="Add tag" onClick={addTag}><Plus size={14} /></button>
            </div>
          </section>
          <section aria-labelledby="keywords">
            <header>
              <h2 id="keywords">Keywords <small>Must have all of these</small></h2>
              <button
                className="text" disabled={!state.words.length}
                onClick={() => {
                  p.onChange({ words: [] })
                  p.onSettle()
                }}
              >
                Clear
              </button>
            </header>
            {state.words.length > 0 && (
              <div className="chips">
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
            )}
            <div className="add">
              <input
                value={word} placeholder="Add a required word" aria-label="Add a keyword"
                onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addWord()}
              />
              <button className="icon" aria-label="Add keyword" onClick={addWord}><Plus size={14} /></button>
            </div>
          </section>
        </div>
      )}
      <div className="panel bar" role="toolbar" aria-label="Color search">
        <button
          className="well" style={{ background: state.hex }} title="Choose the exact color" aria-label="Choose the exact color"
          aria-expanded={open === 'color'} onClick={() => flip('color')}
        />
        {hexField}
        {hueBar}
        {eyedropper}
        <span className="rule" />
        <button className={`filter ${open === 'filters' ? 'down' : ''}`} aria-expanded={open === 'filters'} onClick={() => flip('filters')}>
          <SlidersHorizontal size={14} /> <span>Filters</span> {count > 0 && <b>{count}</b>}
        </button>
        <button className="go" style={{ background: state.hex, color: inkOn(state.hex) }} title="Show 6 images" onClick={p.onSettle}>
          <RefreshCw size={13} className={p.busy ? 'spin' : ''} /> <span>{p.showing ? 'Refresh' : 'Show images'}</span>
        </button>
        {p.showing && (
          <button className="icon" title="Hide these images (Esc)" aria-label="Hide these images" onClick={p.onClear}><X size={15} /></button>
        )}
      </div>
    </div>
  )
}
