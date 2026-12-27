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
