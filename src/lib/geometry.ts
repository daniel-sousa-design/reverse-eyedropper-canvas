import type { Camera, Item, Rect } from './types'

export const toWorld = (c: Camera, x: number, y: number) => ({ x: (x - c.x) / c.z, y: (y - c.y) / c.z })

export const ZOOM_MIN = 0.02
export const ZOOM_MAX = 8

/** Zooms while keeping the point under the cursor still. */
export function zoomAt(c: Camera, x: number, y: number, z: number): Camera {
  const nz = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
  const p = toWorld(c, x, y)
  return { x: x - p.x * nz, y: y - p.y * nz, z: nz }
}

export function bounds(items: Rect[]): Rect | null {
  if (!items.length) return null
  const x = Math.min(...items.map((i) => i.x))
  const y = Math.min(...items.map((i) => i.y))
  return { x, y, w: Math.max(...items.map((i) => i.x + i.w)) - x, h: Math.max(...items.map((i) => i.y + i.h)) - y }
}

export function fit(items: Rect[], w: number, h: number, pad = 90): Camera {
  const b = bounds(items)
  if (!b) return { x: w / 2, y: h / 2, z: 1 }
  const z = Math.max(ZOOM_MIN, Math.min(1, (w - pad * 2) / b.w, (h - pad * 2) / b.h))
  return { x: w / 2 - (b.x + b.w / 2) * z, y: h / 2 - (b.y + b.h / 2) * z, z }
}

export const overlaps = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y

/** The canvas is a square of this size, in pixels at 100%. */
export const CANVAS_SIZE = 8000
/** Room left around the canvas on screen, so its edges can clear the bars. */
const EDGE = 80

/** The edges of a project's canvas. It is larger when images were already placed further out. */
export function limitsFor(items: Rect[]): Rect {
  const b = bounds(items)
  const reach = b ? Math.max(-b.x, -b.y, b.x + b.w, b.y + b.h) + 200 : 0
  const half = Math.ceil(Math.max(CANVAS_SIZE / 2, reach))
  return { x: -half, y: -half, w: half * 2, h: half * 2 }
}

/** Keeps the canvas in view, and stops zooming out once all of it shows. */
export function clampCamera(c: Camera, limits: Rect, view: { w: number; h: number }): Camera {
  const z = Math.max(c.z, (Math.min(view.w, view.h) - EDGE * 2) / limits.w)
  const axis = (at: number, start: number, size: number, room: number) => {
    const low = room - EDGE - (start + size) * z
    const high = EDGE - start * z
    return z > c.z || low > high ? room / 2 - (start + size / 2) * z : Math.min(high, Math.max(low, at))
  }
  return { x: axis(c.x, limits.x, limits.w, view.w), y: axis(c.y, limits.y, limits.h, view.h), z }
}

/** Moves a group back inside the canvas, keeping its arrangement. */
export function inside<T extends Rect>(items: T[], limits: Rect): T[] {
  const b = bounds(items)
  if (!b) return items
  const shift = (at: number, size: number, start: number, room: number) => Math.max(start, Math.min(at, start + room - size)) - at
  const dx = shift(b.x, b.w, limits.x, limits.w)
  const dy = shift(b.y, b.h, limits.y, limits.h)
  return dx || dy ? items.map((i) => ({ ...i, x: i.x + dx, y: i.y + dy })) : items
}

/** The nearest place around `r` that covers nothing and stays in `room`. With none left, a small step aside. */
export function freeSpot(r: Rect, taken: Rect[], room: Rect, gap: number): Rect {
  const far = (s: Rect) => Math.hypot(s.x - r.x, s.y - r.y)
  const near = (s: Rect, t: Rect) => overlaps(s, { x: t.x - gap + 1, y: t.y - gap + 1, w: t.w + gap * 2 - 2, h: t.h + gap * 2 - 2 })
  const xs = [r.x, ...taken.flatMap((t) => [t.x - r.w - gap, t.x + t.w + gap])]
  const ys = [r.y, ...taken.flatMap((t) => [t.y, t.y - r.h - gap, t.y + t.h + gap])]
  const free = xs
    .flatMap((x) => ys.map((y) => ({ ...r, x, y })))
    .filter((s) => s.x >= room.x && s.y >= room.y && s.x + s.w <= room.x + room.w && s.y + s.h <= room.y + room.h)
    .sort((a, b) => far(a) - far(b))
    .find((s) => !taken.some((t) => near(s, t)))
  if (free) return free
  let n = 0
  while (taken.some((t) => Math.abs(t.x - r.x - n * gap) < 1 && Math.abs(t.y - r.y - n * gap) < 1)) n++
  return { ...r, x: r.x + n * gap, y: r.y + n * gap }
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** Scales a selection from one corner. Proportions always stay the same. */
export function resize(items: Item[], corner: Corner, dx: number, dy: number, limits?: Rect): Item[] {
  const b = bounds(items)!
  const right = corner.endsWith('e')
  const bottom = corner.startsWith('s')
  const kx = (b.w + (right ? dx : -dx)) / b.w
  const ky = (b.h + (bottom ? dy : -dy)) / b.h
  const ax = right ? b.x : b.x + b.w
  const ay = bottom ? b.y : b.y + b.h
  const most = limits
    ? Math.min((right ? limits.x + limits.w - ax : ax - limits.x) / b.w, (bottom ? limits.y + limits.h - ay : ay - limits.y) / b.h)
    : Infinity
  const k = Math.min(most, Math.max(24 / Math.min(b.w, b.h), Math.abs(kx - 1) > Math.abs(ky - 1) ? kx : ky))
  return items.map((i) => ({ ...i, x: ax + (i.x - ax) * k, y: ay + (i.y - ay) * k, w: i.w * k, h: i.h * k }))
}

/** A card's place: its top left corner before turning, its size, and its turn in degrees. */
export type Place = Rect & { turn: number }

/**
 * Up to six square cards in an arch that stands on `floor`, with space between them.
 * It takes about 60% of the screen, or all of the width when the screen is narrow.
 */
export function archIn(count: number, view: { w: number; h: number }, ceiling: number, floor: number): Place[] {
  const TURN = 13
  const edge = (TURN * Math.PI) / 180
  const narrow = view.w < 780
  const span = narrow ? view.w - 36 : view.w * 0.6
  const drop = (side: number) => ((span - side) / 2) * Math.tan(edge / 2) + (side / 2) * Math.sin(edge)
  const wanted = Math.min(120, (span / 6) * (narrow ? 0.8 : 0.68))
  const side = Math.max(36, Math.min(wanted, floor - ceiling - drop(wanted)))
  const radius = (span - side) / 2 / Math.sin(edge)
  const top = floor - drop(side) - side
  return Array.from({ length: count }, (_, i) => {
    const turn = ((i - (count - 1) / 2) / 2.5) * TURN
    const angle = (turn * Math.PI) / 180
    return { x: view.w / 2 + radius * Math.sin(angle) - side / 2, y: top + radius * (1 - Math.cos(angle)), w: side, h: side, turn }
  })
}

/** A card's size under the cursor: 10% larger, and the whole picture instead of a square cut from it. */
export function openCard(m: { w: number; h: number }, side: number) {
  const ratio = (m.w || 1) / (m.h || 1)
  const long = Math.min(Math.max(ratio, 1 / ratio), 2.4 / 1.1)
  // Very long pictures keep their proportions and get a shorter side instead.
  const w = ratio >= 1 ? side * 1.1 * long : (side * 1.1 * long) * ratio
  return { w, h: w / ratio }
}

/** Keeps an enlarged image on screen. `box` is where it sits at 100%, which is also the smallest it gets. */
export function clampView(c: Camera, box: Rect, view: { w: number; h: number }): Camera {
  if (c.z <= 1) return { x: 0, y: 0, z: 1 }
  const axis = (at: number, start: number, size: number, room: number) => {
    const low = Math.min(start, room - start - size)
    const a = low - start * c.z
    const b = room - low - (start + size) * c.z
    return Math.min(Math.max(a, b), Math.max(Math.min(a, b), at))
  }
  return { x: axis(c.x, box.x, box.w, view.w), y: axis(c.y, box.y, box.h, view.h), z: c.z }
}

export type Swipe = { sum: number; last: number; time: number; done: boolean }

/**
 * Turns sideways scrolling into steps of one image. A trackpad keeps sending movement
 * after the fingers lift, so one swipe is one step until it goes quiet or speeds up again.
 */
export function swipe(s: Swipe, dx: number, time: number): { state: Swipe; step: -1 | 0 | 1 } {
  const size = Math.abs(dx)
  const fresh = time - s.time > 90 || (s.sum && Math.sign(dx) !== Math.sign(s.sum)) || (s.done && size > s.last * 1.5 + 8)
  const sum = fresh ? dx : s.sum + dx
  const done = !fresh && s.done
  const go = !done && Math.abs(sum) >= 40
  return { state: { sum, last: size, time, done: done || go }, step: go ? (sum > 0 ? 1 : -1) : 0 }
}

/** Spacing of the dotted grid on screen. It doubles or halves so the dots never crowd or thin out. */
export function gridStep(z: number, base = 24): number {
  let step = base * z
  while (step < 16) step *= 2
  while (step >= 32) step /= 2
  return step
}
