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

export type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** Six places above the minimized bar: one row, or two when the screen is narrow. */
export function slotsAbove(bar: Rect, area: Rect, gap = 18): Rect[] {
  const perRow = area.w >= 6 * 150 + 5 * gap ? 6 : 3
  const w = Math.min(216, (area.w - (perRow - 1) * gap) / perRow)
  const left = bar.x + bar.w / 2 - (perRow * w + (perRow - 1) * gap) / 2
  return Array.from({ length: 6 }, (_, i) => ({
    x: left + (i % perRow) * (w + gap),
    y: bar.y - gap - (6 / perRow - Math.floor(i / perRow)) * (w + gap) + gap,
    w,
    h: w,
  }))
}

/** Scales a selection from one corner. Proportions always stay the same. */
export function resize(items: Item[], corner: Corner, dx: number, dy: number): Item[] {
  const b = bounds(items)!
  const right = corner.endsWith('e')
  const bottom = corner.startsWith('s')
  const kx = (b.w + (right ? dx : -dx)) / b.w
  const ky = (b.h + (bottom ? dy : -dy)) / b.h
  const k = Math.max(24 / Math.min(b.w, b.h), Math.abs(kx - 1) > Math.abs(ky - 1) ? kx : ky)
  const ax = right ? b.x : b.x + b.w
  const ay = bottom ? b.y : b.y + b.h
  return items.map((i) => ({ ...i, x: ax + (i.x - ax) * k, y: ay + (i.y - ay) * k, w: i.w * k, h: i.h * k }))
}

/**
 * Six places for images around the picker: two each side, one above and one
 * below, or three each side when the picker is too tall for that. Where the
 * screen has no room, the next free place further out is used.
 */
export function slotsAround(p: Rect, area: Rect, n = 6, cw = 216, ch = 216, gap = 18): Rect[] {
  const cx = p.x + p.w / 2
  const cy = p.y + p.h / 2
  const all: Rect[] = []
  const add = (x: number, y: number) => all.push({ x, y, w: cw, h: ch })
  const col = (k: number) => [p.x - k * (cw + gap), p.x + p.w + gap + (k - 1) * (cw + gap)]
  for (const x of col(1)) for (const y of [cy - ch - gap / 2, cy + gap / 2]) add(x, y)
  add(cx - cw / 2, p.y - ch - gap)
  add(cx - cw / 2, p.y + p.h + gap)
  for (let k = 1; k <= 8; k++)
    for (const x of col(k)) for (const y of [cy - ch - gap / 2, cy + gap / 2, cy - 2 * ch - gap * 1.5, cy + ch + gap * 1.5]) add(x, y)
  for (let row = 0; row < 3; row++)
    for (let k = 0; k <= 6; k++)
      for (const s of k ? [-1, 1] : [1]) {
        add(cx - cw / 2 + s * k * (cw + gap), p.y - (row + 1) * (ch + gap))
        add(cx - cw / 2 + s * k * (cw + gap), p.y + p.h + gap + row * (ch + gap))
      }
  const inside = (r: Rect) => r.x >= area.x && r.y >= area.y && r.x + r.w <= area.x + area.w && r.y + r.h <= area.y + area.h
  const three = col(1).flatMap((x) => [-1, 0, 1].map((k) => ({ x, y: cy - ch / 2 + k * (ch + gap), w: cw, h: ch })))
  if (!all.slice(0, 6).every(inside) && three.every(inside)) return three.slice(0, n)
  const taken: Rect[] = []
  const take = (r: Rect) => {
    if (taken.length < n && !overlaps(r, p, gap - 6) && !taken.some((t) => overlaps(r, t, gap - 6))) taken.push(r)
  }
  all.filter(inside).forEach(take)
  // Off-center pickers: nudge places back onto the screen and try again.
  if (taken.length < n)
    all
      .map((r) => ({
        ...r,
        x: Math.min(Math.max(r.x, area.x), area.x + area.w - r.w),
        y: Math.min(Math.max(r.y, area.y), area.y + area.h - r.h),
      }))
      .forEach(take)
  return taken.length < n && cw > 96 ? slotsAround(p, area, n, cw * 0.82, ch * 0.82, Math.max(10, gap * 0.85)) : taken
}
