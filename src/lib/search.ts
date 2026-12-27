import { signatureOf, coverage, similarity, type Signature } from './match'
import { CHIPS, SEARCH, type Measured } from './sources'
import type { Found, PickerState, SourceId } from './types'

export type Match = Found & { cover: number }
type Pooled = { found: Found; sig: Signature; terms: Set<string> }

const SIZE = 32
const ROUNDS = 3 // pages read per source and word in one search
const pool = new Map<string, Pooled>()
const failed = new Set<string>()
const pages = new Map<string, number>()

function readImage(found: Found, signal: AbortSignal): Promise<Signature> {
  if (!found.thumb) return Promise.reject(new Error('there is no picture to read'))
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const stop = () => {
      img.src = ''
      reject(new Error('stopped'))
    }
    signal.addEventListener('abort', stop, { once: true })
    img.onerror = () => {
      failed.add(found.id)
      reject(new Error('image did not load'))
    }
    img.onload = () => {
      signal.removeEventListener('abort', stop)
      const c = document.createElement('canvas')
      c.width = c.height = SIZE
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, SIZE, SIZE)
      if (!found.w || !found.h) {
        found.w = img.naturalWidth
        found.h = img.naturalHeight
      }
      try {
        resolve(signatureOf(ctx.getImageData(0, 0, SIZE, SIZE).data))
      } catch (e) {
        failed.add(found.id)
        reject(e)
      }
    }
    img.src = found.thumb
  })
}

/**
 * Picks the best few while keeping the sources mixed: each image already
 * taken from a source makes the next one from it slightly less attractive.
 * Cards that only link to a picture take two places at most, unless little else fits.
 */
export function pickMixed<T extends { source: SourceId; score: number }>(list: T[], n: number): T[] {
  const left = [...list]
  const out: T[] = []
  const used: Partial<Record<SourceId, number>> = {}
  while (out.length < n && left.length) {
    let best = 0
    const value = (m: T) => m.score * (1 - 0.06 * (used[m.source] ?? 0)) * (m.source === 'archive' ? 0.85 : 1) * (m.source === 'brandnew' && (used[m.source] ?? 0) >= 2 ? 0.4 : 1)
    for (let i = 1; i < left.length; i++) if (value(left[i]) > value(left[best])) best = i
    const [m] = left.splice(best, 1)
    used[m.source] = (used[m.source] ?? 0) + 1
    out.push(m)
  }
  return out
}

/** Commons adds notes after the ? of an address. Elsewhere that part can say which picture it is. */
export const fileOf = (thumb: string) => (/^https:\/\/[a-z]+\.wikimedia\.org\//.test(thumb) ? thumb.split('?')[0] : thumb)

const STOP = new Set('the and for with from untitled image file photo picture its into over under this that'.split(' '))
export function wordsFrom(title: string): string[] {
  return [...new Set(title.toLowerCase().match(/\p{L}{4,}/gu) ?? [])].filter((w) => !STOP.has(w)).slice(0, 2)
}

export type SearchOptions = {
  picker: PickerState
  available: SourceId[]
  count: number
  skip: Set<string>
  /** Set for "more like this one". */
  like?: Found
  signal: AbortSignal
  onProgress?: (matches: Match[]) => void
}

export async function findImages(o: SearchOptions): Promise<{ matches: Match[]; errors: SourceId[] }> {
  const { picker, like, skip, count } = o
  const sources = picker.sources === 'all' ? o.available : o.available.filter((s) => (picker.sources as SourceId[]).includes(s))
  const chosen = picker.chips
  const must = picker.words
  const extra = like ? wordsFrom(like.title).join(' ') : ''
  const terms = [...new Set([...(chosen.length ? chosen : ['']), ...(extra ? [extra] : [])])]

  // Images are remembered by what they were found with: one tag plus every keyword.
  const tagged = (term: string) => [term, ...must.map((m) => m.toLowerCase()).sort()].join(' + ')

  let seed: Signature | undefined
  if (like) seed = pool.get(like.id)?.sig ?? (await readImage(like, o.signal).catch(() => undefined))

  const rank = () => {
    const list = []
    const shown = new Set<string>()
    for (const p of pool.values()) {
      if (skip.has(p.found.id) || p.found.id === like?.id) continue
      if (!sources.includes(p.found.source) || !terms.some((t) => p.terms.has(tagged(t)))) continue
      // Flickr and Wikipedia can both offer the same file.
      const file = fileOf(p.found.thumb) || p.found.id
      if (shown.has(file)) continue
      shown.add(file)
      const cover = coverage(p.sig, picker.hex)
      const score = seed
        ? 0.75 * similarity(seed, p.sig) + 0.25 * cover + (extra && p.terms.has(tagged(extra)) ? 0.08 : 0) + (p.found.source === like!.source ? 0.04 : 0)
        : cover
      if (seed || cover > 0.08) list.push({ ...p.found, cover, score })
    }
    return pickMixed(list, count)
  }

  // Anything already read this session can answer at once.
  const early = rank()
  const good = (m: Match[]) => m.length >= count && m.every((x) => x.cover >= 0.5)
  if (!seed && good(early)) return { matches: early, errors: [] }

  // Slow sources don't hold up the rest.
  const limit = AbortSignal.any([o.signal, AbortSignal.timeout(9000)])
  const errors = new Set<SourceId>()
  const spent = new Set<string>()
  let lastShown = 0

  const look = async (source: SourceId, term: string) => {
    const key = [source, tagged(term), source === 'arena' ? picker.channels.join() : picker.hex].join('|')
    if (errors.has(source) || spent.has(key)) return
    const page = (pages.get(key) ?? 0) + 1
    // A tag someone wrote has to be in each of its results, just like a keyword.
    const own = chosen.includes(term) && !CHIPS.includes(term)
    const query = own ? { term: '', must: [...must, term] } : { term, must }
    let found: Measured[]
    try {
      found = await SEARCH[source]({ hex: picker.hex, ...query, channels: picker.channels, page, signal: limit })
      pages.set(key, page)
    } catch {
      if (!o.signal.aborted && !limit.aborted) errors.add(source)
      return
    }
    let fresh = 0
    await Promise.allSettled(
      found.filter((f) => (f.thumb || f.sig) && f.pageUrl && !failed.has(f.id)).map(async ({ sig: measured, ...f }) => {
        const known = pool.get(f.id)
        if (known) return void known.terms.add(tagged(term))
        fresh++
        const sig = measured ?? (await readImage(f, limit))
        pool.set(f.id, { found: f, sig, terms: new Set([tagged(term)]) })
        if (o.onProgress && Date.now() - lastShown > 700) {
          lastShown = Date.now()
          o.onProgress(rank())
        }
      }),
    )
    // A page of Are.na without the keyword doesn't mean the next one has none.
    if (!fresh && !(source === 'arena' && query.must.length)) spent.add(key)
  }

  // Look further until most of every picture has the color. Each source goes at its own pace.
  await Promise.all(
    sources.map(async (source) => {
      for (let round = 0; round < ROUNDS && !limit.aborted; round++) {
        await Promise.all(terms.map((term) => look(source, term)))
        if (good(rank())) break
      }
    }),
  )
  if (o.signal.aborted) throw new DOMException('Replaced by a newer search', 'AbortError')
  return { matches: rank(), errors: [...errors] }
}
