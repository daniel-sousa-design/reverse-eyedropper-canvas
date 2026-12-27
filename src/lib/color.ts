export type RGB = [number, number, number]
export type HSV = { h: number; s: number; v: number }
export type Lab = [number, number, number]

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))

/** Accepts 3 or 6 digits, with or without #. Returns #RRGGBB, or null. */
export function normalizeHex(input: string): string | null {
  const s = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toUpperCase()}`
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${[...s].map((c) => c + c).join('').toUpperCase()}`
  return null
}

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))
  }
  return [f(5), f(3), f(1)]
}

export function rgbToHsv([r, g, b]: RGB): HSV {
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
  }
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max / 255 }
}

/** Hue in degrees, saturation and lightness in percent. */
export function rgbToHsl(rgb: RGB) {
  const { h } = rgbToHsv(rgb)
  const max = Math.max(...rgb) / 255
  const min = Math.min(...rgb) / 255
  const l = (max + min) / 2
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1))
  return { h, s: s * 100, l: l * 100 }
}

const linear = (c: number) => {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** OKLab: a color space where distance is close to how different two colors look. */
export function rgbToLab([r8, g8, b8]: RGB): Lab {
  const r = linear(r8)
  const g = linear(g8)
  const b = linear(b8)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function labToHex([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return rgbToHex(out.map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)))) as unknown as RGB)
}

const NAMES: [string, string][] = [
  ['red', '#E02020'], ['orange', '#F08A24'], ['yellow', '#F7D417'], ['green', '#2E9E44'],
  ['lime green', '#A4D42A'], ['turquoise', '#35C9BE'], ['teal', '#11797D'], ['light blue', '#8CC8F0'],
  ['blue', '#2062D8'], ['navy blue', '#152A5C'], ['purple', '#7A35B8'], ['lilac', '#C3A5E0'],
  ['pink', '#F49AC1'], ['magenta', '#DB2B96'], ['coral', '#FA7A62'], ['burgundy', '#6E1527'],
  ['brown', '#7A4A24'], ['beige', '#DFC9A3'], ['cream', '#F7EFD8'], ['gold', '#C99A2E'],
  ['olive green', '#76792B'], ['dark green', '#14472B'], ['mint green', '#A9E5C5'],
  ['black', '#0C0C0C'], ['grey', '#8A8A8A'], ['white', '#FCFCFC'],
]
const NAMED_LABS = NAMES.map(([name, hex]) => [name, rgbToLab(hexToRgb(hex))] as const)

export function distance(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** The everyday word for a color, used to phrase the text searches. */
export function colorName(hex: string): string {
  const lab = rgbToLab(hexToRgb(hex))
  return NAMED_LABS.reduce((best, n) => (distance(n[1], lab) < distance(best[1], lab) ? n : best))[0]
}

/** Black or white, whichever reads better on the color. */
export function inkOn(hex: string): string {
  return rgbToLab(hexToRgb(hex))[0] > 0.68 ? '#000000' : '#FFFFFF'
}
