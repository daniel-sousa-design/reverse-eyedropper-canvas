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

/** Six places in the middle of the free part of the screen: two rows of three, or three of two when it's narrow. */
export function slotsIn(area: Rect, gap = 20): Rect[] {
  const cols = area.w >= 560 ? 3 : 2
  const rows = 6 / cols
  const w = Math.min(280, (area.w - (cols - 1) * gap) / cols)
  const h = Math.min(290, (area.h - (rows - 1) * gap) / rows)
  const x = area.x + (area.w - cols * w - (cols - 1) * gap) / 2
  const y = area.y + (area.h - rows * h - (rows - 1) * gap) / 2
  return Array.from({ length: 6 }, (_, i) => ({ x: x + (i % cols) * (w + gap), y: y + Math.floor(i / cols) * (h + gap), w, h }))
}

/** Spacing of the dotted grid on screen. It doubles or halves so the dots never crowd or thin out. */
export function gridStep(z: number, base = 24): number {
  let step = base * z
  while (step < 16) step *= 2
  while (step >= 32) step /= 2
  return step
}
