import jpeg from 'npm:jpeg-js@0.4.4'
import UPNG from 'npm:upng-js@2.1.0'
import { GifReader } from 'npm:omggif@1.0.10'

const HOME = 'https://www.underconsideration.com/brandnew/'
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' }
const text = (html: string) =>
  html.replace(/<[^>]*>/g, ' ')
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10) || 32))
    .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
    .replace(/\s+/g, ' ').trim()
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** An address on this site, or nothing. */
function own(url: string | undefined) {
  try {
    const u = new URL(url ?? '', HOME)
    u.protocol = 'https:'
    return u.href.startsWith(HOME) ? u.href : ''
  } catch {
    return ''
  }
}

/** The posts in one list: the lead picture that anyone can see, the title and the address. */
export function readList(html: string) {
  const items: { image: string; article: string; title: string; words: string }[] = []
  // Below the list, every page repeats the same few big stories.
  for (const block of html.split('<!--END main-->')[0].split(/<div class="module">/).slice(1)) {
    const article = own(block.match(/<a href="([^"]*\/archives\/(?!tag\/)[^"]+\.php)"/)?.[1])
    const image = own(block.match(/background-image:\s*url\(['"]?([^'")]+)/)?.[1] ?? block.match(/<img[^>]*src="([^"]+)"/)?.[1])
    if (!article || !/\.(png|jpe?g|gif)$/i.test(image) || image.includes('/themes/')) continue
    const heads = [...block.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => text(m[2].replace(/<span[\s\S]*?<\/span>/g, '')))
    // Some short posts have a one-word label above the real title.
    const title = heads.find((h) => h.split(' ').length > 2) ?? heads.at(-1) ?? ''
    if (title) items.push({ image, article, title, words: plain(heads.join(' ')) })
  }
  return items
}

export const hasNext = (html: string, next: string) => html.includes(`"${next}"`) || html.includes(`"${next}/"`)

/** Whether robots.txt keeps automated readers out of an address. */
export function forbidden(robots: string, url: string) {
  const { pathname } = new URL(url)
  let mine = false
  let named = false
  for (const line of robots.split(/\r?\n/)) {
    const [, field, value] = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) ?? []
    if (!field) continue
    if (/^user-agent$/i.test(field)) {
      if (named) mine ||= value === '*'
      else mine = value === '*'
      named = true
      continue
    }
    named = false
    if (mine && /^disallow$/i.test(field) && value && pathname.startsWith(value.replace(/\*.*$/, ''))) return true
  }
  return false
}

type Pixels = { width: number; height: number; data: Uint8Array }

function decode(bytes: Uint8Array): Pixels {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 120 })
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const png = UPNG.decode(bytes.buffer as ArrayBuffer)
    return { width: png.width, height: png.height, data: new Uint8Array(UPNG.toRGBA8(png)[0]) }
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49) {
    const gif = new GifReader(bytes)
    const data = new Uint8Array(gif.width * gif.height * 4)
    gif.decodeAndBlitFrameRGBA(0, data)
    return { width: gif.width, height: gif.height, data }
  }
  throw new Error('unknown picture format')
}

const SIZE = 32

/** The colors in a picture and how much of it each one takes. Not enough to draw it again. */
export function colorsOf(bytes: Uint8Array): number[] {
  const { width, height, data } = decode(bytes)
  const cells = new Map<number, [number, number, number, number]>()
  for (let cy = 0; cy < SIZE; cy++)
    for (let cx = 0; cx < SIZE; cx++) {
      const x0 = Math.floor((cx * width) / SIZE)
      const y0 = Math.floor((cy * height) / SIZE)
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / SIZE))
      const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * height) / SIZE))
      // A quarter of the pixels each way is plenty for an average.
      const step = Math.max(1, Math.floor((x1 - x0) / 16))
      const sum = [0, 0, 0]
      let n = 0
      for (let y = y0; y < y1; y += step)
        for (let x = x0; x < x1; x += step) {
          const i = (y * width + x) * 4
          const alpha = data[i + 3] / 255
          for (let c = 0; c < 3; c++) sum[c] += data[i + c] * alpha + 255 * (1 - alpha)
          n++
        }
      const [r, g, b] = sum.map((s) => s / n)
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
      const cell = cells.get(key) ?? [0, 0, 0, 0]
      cells.set(key, [cell[0] + r, cell[1] + g, cell[2] + b, cell[3] + 1])
    }
  const top = [...cells.values()].sort((a, b) => b[3] - a[3]).slice(0, 32)
  const round = (n: number) => Math.round(n * 1e4) / 1e4
  return top.flatMap(([r, g, b, n]) => [...toLab(r / n, g / n, b / n), n / SIZE ** 2].map(round))
}

/** The same OKLab as the app uses, in src/lib/color.ts. */
function toLab(r: number, g: number, b: number) {
  const [lr, lg, lb] = [r, g, b].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
