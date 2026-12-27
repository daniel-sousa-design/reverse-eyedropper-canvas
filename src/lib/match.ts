import { hexToRgb, rgbToLab, type Lab } from './color'

/** What we keep about an image after reading its pixels once. */
export type Signature = { pixels: Lab[]; histogram: Map<number, number> }

const FULL = 0.06 // up to this distance a pixel counts completely
const NONE = 0.16 // from this distance on it doesn't count at all
const TINT = 1.4 // a different tint is more noticeable than a lighter or darker shade

const bin = ([l, a, b]: Lab) =>
  Math.min(4, Math.floor(l * 5)) * 100 + Math.round((a + 0.4) / 0.08) * 10 + Math.round((b + 0.4) / 0.08)

/** RGBA bytes to a signature. Transparent pixels are read as white paper. */
export function signatureOf(rgba: ArrayLike<number>): Signature {
  const pixels: Lab[] = []
  const histogram = new Map<number, number>()
  const count = rgba.length / 4
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] / 255
    const over = (c: number) => c * alpha + 255 * (1 - alpha)
    const lab = rgbToLab([over(rgba[i]), over(rgba[i + 1]), over(rgba[i + 2])])
    pixels.push(lab)
    histogram.set(bin(lab), (histogram.get(bin(lab)) ?? 0) + 1 / count)
  }
  return { pixels, histogram }
}

/** The same, from colors measured earlier: lightness, a, b and share, four numbers for each color. */
export function signatureFrom(colors: number[]): Signature {
  const pixels: Lab[] = []
  const histogram = new Map<number, number>()
  for (let i = 0; i + 3 < colors.length; i += 4) {
    const lab: Lab = [colors[i], colors[i + 1], colors[i + 2]]
    for (let n = Math.round(colors[i + 3] * 1024); n > 0; n--) pixels.push(lab)
    histogram.set(bin(lab), (histogram.get(bin(lab)) ?? 0) + colors[i + 3])
  }
  return { pixels, histogram }
}

/** Share of the picture, 0 to 1, that looks like the color. Near shades count partly. */
export function coverage(sig: Signature, hex: string): number {
  const target = rgbToLab(hexToRgb(hex))
  const chroma = Math.hypot(target[1], target[2])
  let sum = 0
  for (const p of sig.pixels) {
    const d = Math.hypot(p[0] - target[0], TINT * (p[1] - target[1]), TINT * (p[2] - target[2]))
    if (d >= NONE) continue
    // Pale colors sit close to grey, so a tinted color also needs pixels with that same tint.
    const tint = chroma < 0.03 ? 1 : (p[1] * target[1] + p[2] * target[2]) / chroma ** 2
    sum += (d <= FULL ? 1 : (NONE - d) / (NONE - FULL)) * Math.min(1, Math.max(0, (tint - 0.3) / 0.4))
  }
  return sig.pixels.length ? sum / sig.pixels.length : 0
}

/** How much two pictures share the same palette, 0 to 1. */
export function similarity(a: Signature, b: Signature): number {
  let sum = 0
  for (const [k, v] of a.histogram) sum += Math.min(v, b.histogram.get(k) ?? 0)
  return sum
}
