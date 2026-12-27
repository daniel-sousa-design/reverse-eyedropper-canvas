import { IMAGES_FUNCTION } from '../../config'
import { colorName, distance, hexToRgb, labToHex, rgbToHsl, rgbToLab, type Lab } from '../color'
import { signatureFrom, type Signature } from '../match'
import { LINK_SIZE } from '../paste'
import { supabase } from '../store'
import type { Found, Share, SourceId } from '../types'

/** `term` is one tag. `must` holds the keywords that every result needs. */
export type Query = { hex: string; term: string; must: string[]; channels: string[]; page: number; signal: AbortSignal }

export const SOURCES: { id: SourceId; name: string; needsKey?: boolean }[] = [
  { id: 'arena', name: 'Are.na' },
  { id: 'flickr', name: 'Flickr' },
  { id: 'wikipedia', name: 'Wikipedia' },
  { id: 'artic', name: 'Art Institute of Chicago' },
  { id: 'europeana', name: 'Europeana', needsKey: true },
  { id: 'openverse', name: 'Openverse', needsKey: true },
  { id: 'pexels', name: 'Pexels', needsKey: true },
  { id: 'archive', name: 'Internet Archive' },
  { id: 'brandnew', name: 'Brand New' },
]
export const sourceName = (id: string) =>
  ({ pinterest: 'Pinterest', link: 'Web link' })[id] ?? SOURCES.find((s) => s.id === id)?.name ?? id

export const CHIPS = ['image', 'photograph', 'illustration', 'logotype', 'packaging', 'poster', 'typography', 'editorial']

/** Public Are.na channels that stand in for its search, which is a paid feature. */
export const CHANNELS: Record<string, string[]> = {
  photograph: ['color-photography', 'photography-references-people', 'photography-fwdihxaml5q', 'photography-hovegvnznwm'],
  illustration: ['illustration-xuyckaxtgdo', 'illustration-fzgvxuvph-0', 'illustration-vfekxh09jby', 'illustration-cqtgw-lkmte'],
  logotype: ['branding-logotype-ko5kriuvzle', 'graphic-logos-qmmqa1jwfm', 'b-02-wordmarks-logos', 'logo-yoasg7alytg'],
  packaging: ['packaging-ht9cipj2lqm', 'packaging-cfvkhoiclz8', 'packaging-product-design', 'packaging-axv4oxxkaqk'],
  poster: ['graphic-design-poster', 'poster-inspiration-1519680639', 'design-graficos'],
  typography: ['typography-6b70w6gphk4', 'type-type-3tmqm4ublj4'],
  editorial: ['vs-editorial-spread', 'prnt-editorial-book-spread', 'editorial-uwzg0hx78um', 'book-layout-design'],
  '': ['design-graficos', 'real-graphic-design', 'packaging-ht9cipj2lqm', 'graphic-design-poster'],
}

const https = (u: unknown): string => (typeof u === 'string' && u.startsWith('https://') ? u : '')
const text = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? ''

/** Many uploads are named by a camera or an app, which says nothing. */
export const readable = (title: string | null) =>
  !title || /\.(png|jpe?g|gif|webp|avif)\b/i.test(title) || /^\S{26,}$/.test(title) || /^\S*\d{4,}\S*$/.test(title) ? 'Untitled' : title

/** Search engines read signs such as - and quotes as commands. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Whether a text has every keyword as whole words, singular or plural. */
export function hasAll(text: string, must: string[]) {
  const words = new Set(plain(text).split(' ').flatMap((w) => [w, w.replace(/s$/, ''), w.replace(/es$/, '')]))
  return must.every((m) => plain(m).split(' ').every((w) => words.has(w) || words.has(w.replace(/s$/, ''))))
}

/** What to ask Wikipedia and Commons, which look for all words by default. */
export function wikiWords(hex: string, term: string, must: string[]) {
  if (!must.length) return `${colorName(hex)} ${term}`.trim()
  // One keyword has to be in the title, because long texts mention almost anything.
  const words = must.flatMap((m) => plain(m).split(' ')).map((w) => (must.length === 1 ? `intitle:${w}` : w))
  return [...(term && term !== 'image' ? [term] : []), ...words].join(' ')
}

async function json(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`)
  return res.json()
}

const cache = new Map<string, Promise<any>>()
function cachedJson(url: string, signal: AbortSignal) {
  let hit = cache.get(url)
  if (!hit) {
    hit = json(url, signal)
    cache.set(url, hit)
    hit.catch(() => cache.delete(url))
  }
  return hit
}

async function arena({ term, must, channels, page, signal }: Query): Promise<Found[]> {
  const slugs = [...new Set([...channels, ...(CHANNELS[term] ?? (CHIPS.includes(term) || !term ? CHANNELS[''] : []))])]
  const lists = await Promise.allSettled(
    slugs.map(async (slug) => {
      const base = `https://api.are.na/v3/channels/${encodeURIComponent(slug)}/contents?per=${must.length ? 100 : 60}`
      const first = await cachedJson(`${base}&page=1`, signal)
      const n = ((page - 1) % (first.meta?.total_pages || 1)) + 1
      const data = n === 1 ? first : await cachedJson(`${base}&page=${n}`, signal)
      return (data.data as any[])
        .filter((b) => b.image?.small?.src && b.visibility !== 'private')
        // Its search is paid, so keywords are looked for in what people wrote about each image.
        .filter((b) => !must.length || hasAll([slug, b.title, b.description?.plain, b.source?.title, b.image.alt_text].filter(Boolean).join(' '), must))
        .map((b): Found => ({
          id: `arena:${b.id}`,
          source: 'arena',
          title: readable(b.title),
          credit: b.user?.name ? `Added by ${b.user.name}` : '',
          pageUrl: `https://www.are.na/block/${b.id}`,
          thumb: https(b.image.small.src),
          full: https(b.image.medium?.src ?? b.image.small.src),
          w: b.image.small.width || b.image.width || 400,
          h: b.image.small.height || b.image.height || 400,
        }))
    }),
  )
  if (lists.length && lists.every((l) => l.status === 'rejected')) throw (lists[0] as PromiseRejectedResult).reason
  return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []))
}

/** Wikimedia makes previews in set widths, and none wider than the original. */
export function widerPreview(thumb: string, width: number, svg = false) {
  const size = svg || width > 1280 ? 1280 : width > 960 ? 960 : 0
  return size ? thumb.replace(/\/500px-/, `/${size}px-`) : thumb
}

const wiki = { action: 'query', format: 'json', origin: '*', generator: 'search' }

async function commonsFiles(search: string, page: number, limit: number, signal: AbortSignal) {
  const q = new URLSearchParams({
    ...wiki, gsrsearch: `${search} filetype:bitmap`, gsrnamespace: '6', gsrlimit: String(limit), gsroffset: String((page - 1) * limit),
    prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|Credit', iiurlwidth: '500',
  })
  const data = await json(`https://commons.wikimedia.org/w/api.php?${q}`, signal)
  return Object.values<any>(data.query?.pages ?? {}).filter((p) => p.imageinfo?.[0]?.thumburl).map((p) => {
    const i = p.imageinfo[0]
    const name = p.title.replace(/^File:/, '')
    return {
      name, title: name.replace(/\.\w+$/, ''), origin: String(i.extmetadata?.Credit?.value ?? ''),
      credit: [text(i.extmetadata?.Artist?.value ?? ''), i.extmetadata?.LicenseShortName?.value].filter(Boolean).join(', '),
      pageUrl: https(i.descriptionurl), thumb: https(i.thumburl), full: https(widerPreview(i.thumburl, i.width)), w: i.thumbwidth, h: i.thumbheight,
    }
  })
}

async function wikipedia({ hex, term, must, page, signal }: Query): Promise<Found[]> {
  const words = wikiWords(hex, term, must)
  const articles = new URLSearchParams({
    ...wiki, gsrsearch: words, gsrlimit: '30', gsroffset: String((page - 1) * 30),
    prop: 'pageimages|info', piprop: 'thumbnail|name|original', pithumbsize: '500', pilimit: '30', inprop: 'url',
  })
  const [a, f] = await Promise.allSettled([json(`https://en.wikipedia.org/w/api.php?${articles}`, signal), commonsFiles(words, page, 30, signal)])
  if (a.status === 'rejected' && f.status === 'rejected') throw a.reason
  const out: Found[] = []
  if (a.status === 'fulfilled')
    for (const p of Object.values<any>(a.value.query?.pages ?? {}))
      if (p.thumbnail)
        out.push({
          id: `wiki:${p.pageimage}`, source: 'wikipedia', title: p.title, credit: 'Wikipedia article',
          pageUrl: https(p.fullurl), thumb: https(p.thumbnail.source),
          full: https(widerPreview(p.thumbnail.source, p.original?.width ?? 0, /\.svg$/i.test(p.pageimage))),
          w: p.thumbnail.width, h: p.thumbnail.height,
        })
  if (f.status === 'fulfilled')
    for (const { name, origin, ...file } of f.value) out.push({ ...file, id: `wiki:${name.replaceAll(' ', '_')}`, source: 'wikipedia' })
  return out
}

/** The photo's own page, from the note that Commons keeps about where a file came from. */
export const flickrPage = (origin: string) => origin.match(/https:\/\/(?:www\.)?flickr\.com\/photos\/[\w@-]+\/\d+/)?.[0] ?? ''

/** Flickr's own search is paid. Wikimedia Commons holds millions of its openly licensed photos. */
async function flickr({ hex, term, must, page, signal }: Query): Promise<Found[]> {
  const words = wikiWords(hex, term === 'photograph' || term === 'image' ? '' : term, must)
  const files = await commonsFiles(`${words} insource:"flickr.com"`, page, 40, signal)
  return files.flatMap(({ name, origin, ...file }) => {
    const pageUrl = flickrPage(origin)
    // Copies on Commons end in the photo's number on Flickr.
    return pageUrl ? [{ ...file, title: file.title.replace(/ \(\d{8,}\)$/, ''), pageUrl, id: `flickr:${name.replaceAll(' ', '_')}`, source: 'flickr' as const }] : []
  })
}

/** The museum stores one main color per work, so it can filter by color itself. */
export function articQuery(hex: string, term: string, must: string[], page: number) {
  const { h, s, l } = rgbToHsl(hexToRgb(hex))
  const range = (field: string, gte: number, lte: number) => ({ range: { [`color.${field}`]: { gte: Math.round(gte), lte: Math.round(lte) } } })
  const rules: object[] = [{ term: { is_public_domain: true } }, range('l', Math.max(0, l - 18), Math.min(100, l + 18))]
  if (s < 12 || l < 8 || l > 94) rules.push(range('s', 0, 18))
  else {
    rules.push(range('s', Math.max(10, s - 40), 100))
    const lo = h - 14
    const hi = h + 14
    if (lo < 0) rules.push({ bool: { should: [range('h', lo + 360, 360), range('h', 0, hi)] } })
    else if (hi > 360) rules.push({ bool: { should: [range('h', lo, 360), range('h', 0, hi - 360)] } })
    else rules.push(range('h', lo, hi))
  }
  for (const word of must)
    rules.push({ multi_match: { query: word, type: 'cross_fields', operator: 'and', fields: ['title', 'term_titles', 'subject_titles'] } })
  return {
    ...(term && term !== 'image' ? { q: term } : {}),
    query: { bool: { must: rules } },
    fields: 'id,title,artist_title,date_display,image_id,thumbnail',
    limit: 40,
    page,
  }
}

/** Some browsers get stopped at the museum's door. Then our function asks for them. */
let viaFunction = false

async function artic({ hex, term, must, page, signal }: Query): Promise<Found[]> {
  const params = encodeURIComponent(JSON.stringify(articQuery(hex, term, must, page)))
  let data
  if (!viaFunction)
    try {
      data = await json(`https://api.artic.edu/api/v1/artworks/search?params=${params}`, signal)
    } catch (e) {
      if (signal.aborted) throw e
      viaFunction = true
    }
  data ??= await json(`${IMAGES_FUNCTION}?artic=${params}`, signal)
  return (data.data as any[])
    .filter((d) => d.image_id)
    .map((d) => {
      const w = d.thumbnail?.width || 400
      const h = d.thumbnail?.height || 400
      const iiif = (size: number) =>
        viaFunction ? `${IMAGES_FUNCTION}?iiif=${d.image_id}&size=${size}` : `https://www.artic.edu/iiif/2/${d.image_id}/full/${size},/0/default.jpg`
      return {
        id: `artic:${d.id}`, source: 'artic', title: d.title, credit: [d.artist_title, d.date_display].filter(Boolean).join(', '),
        pageUrl: `https://www.artic.edu/artworks/${d.id}`, thumb: iiif(400), full: iiif(843), w: 400, h: Math.round((400 * h) / w),
      } as Found
    })
}

async function archive({ hex, term, must, page, signal }: Query): Promise<Found[]> {
  const words = (term && term !== 'image' ? [term] : must.length ? [] : [colorName(hex)]).map((w) => `(${plain(w)})`)
  words.push(...must.map((m) => `(title:(${plain(m)}) OR subject:(${plain(m)}))`))
  const q = new URLSearchParams({ q: `${words.join(' AND ')} AND mediatype:image`, rows: '30', page: String(page), output: 'json', sort: 'downloads desc' })
  for (const f of ['identifier', 'title', 'creator']) q.append('fl[]', f)
  const data = await json(`https://archive.org/advancedsearch.php?${q}`, signal)
  return (data.response?.docs as any[]).map((d) => {
    // archive.org doesn't let a web page read its pixels, so the picture goes through our function.
    const thumb = `${IMAGES_FUNCTION}?archive=${encodeURIComponent(d.identifier)}`
    return {
      id: `archive:${d.identifier}`, source: 'archive', title: String(d.title ?? d.identifier), credit: [d.creator].flat().filter(Boolean).join(', '),
      pageUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`, thumb, full: thumb, w: 0, h: 0,
    }
  })
}

const keyed = (source: SourceId) => async ({ hex, term, must, page, signal }: Query): Promise<Found[]> => {
  const q = new URLSearchParams({ source, hex, name: colorName(hex), term: [...must, term].join(' ').trim(), page: String(page) })
  return (await json(`${IMAGES_FUNCTION}?${q}`, signal)).images
}

/** The largest shares first, with near repeats counted together. */
export function mainColors(colors: number[], most = 5): Share[] {
  const kept: { lab: Lab; part: number }[] = []
  for (let i = 0; i + 3 < colors.length; i += 4) {
    const lab: Lab = [colors[i], colors[i + 1], colors[i + 2]]
    const same = kept.find((k) => distance(k.lab, lab) <= 0.08)
    if (same) same.part += colors[i + 3]
    else kept.push({ lab, part: colors[i + 3] })
  }
  return kept.sort((a, b) => b.part - a.part).filter((k) => k.part >= 0.01).slice(0, most).map((k) => [labToHex(k.lab), Math.round(k.part * 100) / 100])
}

/** How each ready-made tag shows up in titles and tags there. Its words are matched by how they begin. */
const LINKED_WORDS: Record<string, string> = {
  photograph: 'photo', illustration: 'illustrat', logotype: 'logo', packaging: 'packag', poster: 'poster', typography: 'typograph', editorial: 'editorial',
}

/** Brand New has no search for apps. A slow reader measured its public pictures ahead of time, and only their links are kept. */
async function brandnew({ hex, term, must, page, signal }: Query): Promise<Measured[]> {
  const [l, a, b] = rgbToLab(hexToRgb(hex))
  const singular = (w: string) => (w.length > 3 ? w.replace(/s$/, '') : w)
  const need = [...(LINKED_WORDS[term] ? [LINKED_WORDS[term]] : term && term !== 'image' ? plain(term).split(' ').map(singular) : []), ...must.flatMap((m) => plain(m).split(' ').map(singular))]
  const { data, error } = await supabase.rpc('linked_matches', { l, a, b, need, skip: (page - 1) * 30 }).abortSignal(signal)
  if (error) throw error
  return (data as { id: number; site: SourceId; image_url: string; title: string; colors: number[] }[]).map((r) => ({
    id: `${r.site}:${r.id}`, source: r.site, title: r.title, credit: '', pageUrl: https(r.image_url), thumb: '', full: '', ...LINK_SIZE,
    colors: mainColors(r.colors), sig: signatureFrom(r.colors),
  }))
}

/** A result that comes with its measurements, so there's no picture to read. */
export type Measured = Found & { sig?: Signature }

export const SEARCH: Record<SourceId, (q: Query) => Promise<Measured[]>> = {
  arena, flickr, wikipedia, artic, archive, brandnew,
  openverse: keyed('openverse'), pexels: keyed('pexels'), europeana: keyed('europeana'),
}

/** The sharpest version for a large view. The Internet Archive only lists its files one item at a time. */
export async function largest(m: Found): Promise<string> {
  if (m.source !== 'archive') return m.full
  try {
    const id = encodeURIComponent(m.id.slice('archive:'.length))
    const { result } = await json(`https://archive.org/metadata/${id}/files`, AbortSignal.timeout(8000))
    const images = (result as any[]).filter((f) => f.source === 'original' && /\.(jpe?g|png|webp|gif)$/i.test(f.name) && !f.name.startsWith('__ia_thumb') && Number(f.size) < 12e6)
    // With several pictures there's no telling which one the preview shows.
    return images.length === 1 ? `https://archive.org/download/${id}/${images[0].name.split('/').map(encodeURIComponent).join('/')}` : m.full
  } catch {
    return m.full
  }
}

/** The sources that work right now. Three of them only appear once their key is saved. */
export async function availableSources(): Promise<SourceId[]> {
  const open = SOURCES.filter((s) => !s.needsKey).map((s) => s.id)
  try {
    const { ready } = await json(`${IMAGES_FUNCTION}?ready`, AbortSignal.timeout(6000))
    return SOURCES.map((s) => s.id).filter((id) => open.includes(id) || ready.includes(id))
  } catch {
    return open
  }
}

/** Accepts a channel link or just its last part. */
export function channelSlug(input: string): string | null {
  const s = input.trim()
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?are\.na\/[^/\s]+\/([a-z0-9-]+)\/?(?:[?#].*)?$/i)
  if (m) return m[1]
  return /^[a-z0-9]+(-[a-z0-9]+)+$/i.test(s) ? s : null
}
