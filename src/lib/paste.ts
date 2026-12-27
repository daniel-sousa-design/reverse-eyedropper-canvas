import { colorName, hexToRgb, rgbToLab } from './color'
import type { Item } from './types'

export const PIN_SIZE = { w: 345, h: 520 }

export type Pasted =
  | { kind: 'pin'; pinId: string; url: string }
  | { kind: 'image'; url: string }
  | { kind: 'short-pin' }
  | { kind: 'nothing' }

/** Works out what a pasted link is. Pins are shown with Pinterest's own embed. */
export function readPasted(raw: string): Pasted {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return { kind: 'nothing' }
  }
  if (url.protocol !== 'https:') return { kind: 'nothing' }
  if (url.hostname === 'pin.it') return { kind: 'short-pin' }
  if (/^([a-z]{2,3}\.)?pinterest\.(com|[a-z]{2,3}|co\.uk|com\.[a-z]{2})$|^www\.pinterest\./.test(url.hostname)) {
    const m = url.pathname.match(/^\/pin\/(?:[^/]*--)?(\d+)/)
    return m ? { kind: 'pin', pinId: m[1], url: `https://www.pinterest.com/pin/${m[1]}/` } : { kind: 'nothing' }
  }
  return { kind: 'image', url: url.href }
}

/**
 * Pinterest's own pin widget, in a frame that can't touch the rest of the app.
 * It reports its height, because every pin has a different one.
 */
export const pinFrame = (item: Item) => `<!doctype html><style>body{margin:0;overflow:hidden}#p{width:${PIN_SIZE.w}px}</style>
<div id="p"><a data-pin-do="embedPin" data-pin-width="medium" href="https://www.pinterest.com/pin/${item.pageUrl.match(/\/pin\/(\d+)/)?.[1] ?? ''}/"></a></div>
<script>new ResizeObserver(()=>parent.postMessage({pinHeight:document.getElementById('p').offsetHeight},'*')).observe(document.getElementById('p'))</script>
<script async src="https://assets.pinterest.com/js/pinit.js"></script>`

export const pinterestSearch = (words: string) => `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(words)}`
export const googleSearch = (words: string) => `https://www.google.com/search?udm=2&q=${encodeURIComponent(words)}`

const FLICKR_COLORS: [string, string][] = [
  ['#FF2000', '0'], ['#A24615', '1'], ['#FF7C00', '2'], ['#FF9F9C', 'b'], ['#FFFA00', '4'], ['#FFCF00', '3'], ['#90E200', '5'], ['#00AB00', '6'],
  ['#00B2D4', '7'], ['#0062C6', '8'], ['#8C20BA', '9'], ['#F52394', 'a'], ['#FFFFFF', 'c'], ['#7C7C7C', 'd'], ['#000000', 'e'],
]
/** Flickr's search page filters by one of 15 colors, so the nearest one is used. */
export function flickrSearch(hex: string, words: string) {
  const lab = (h: string) => rgbToLab(hexToRgb(h))
  const [l, a, b] = lab(hex)
  const far = (h: string) => {
    const c = lab(h)
    return Math.hypot(l - c[0], a - c[1], b - c[2])
  }
  const code = FLICKR_COLORS.reduce((best, c) => (far(c[0]) < far(best[0]) ? c : best))[1]
  return `https://www.flickr.com/search/?${new URLSearchParams({ text: words || colorName(hex), color_codes: code })}`
}

/** Behance filters by the exact color. */
export const behanceSearch = (hex: string, words: string) =>
  `https://www.behance.net/search/projects${words ? `/${encodeURIComponent(words)}` : ''}?color_hex=${hex.slice(1)}&color_range=20`

/**
 * Design magazines. Their articles belong to them, so the app only opens their own search.
 * All of them look for every word at once, so one tag is enough next to the keywords.
 */
export function magazineSearches(hex: string, tags: string[], keywords: string[]) {
  const words = [...tags.slice(0, 1), ...keywords].join(' ')
  const colored = encodeURIComponent(`${colorName(hex)} ${words}`.trim())
  return [
    { name: 'The Brand Identity', url: `https://the-brandidentity.com/search?q=${colored}` },
    // Its articles rarely name colors, so a color would hide most of them.
    { name: 'It’s Nice That', url: `https://www.itsnicethat.com/search?terms=${encodeURIComponent(words || colorName(hex))}` },
    { name: 'Brand New', url: `https://www.underconsideration.com/brandnew/?s=${colored}` },
  ]
}
