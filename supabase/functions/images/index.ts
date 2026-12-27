// A small helper for the web app. It holds the free API keys of three sources
// and fetches archive.org previews, which a web page can't read by itself.
//
//   ?ready                       which keyed sources have a key
//   ?archive=<identifier>        an archive.org preview image
//   ?artic=<query>               a search at the Art Institute of Chicago
//   ?iiif=<image id>&size=       one of its images
//   ?source=&hex=&name=&term=&page=   a search in one keyed source

const ORIGINS = [/^https:\/\/daniel-sousa-design\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/]
const env = (k: string) => Deno.env.get(k) ?? ''
const READY: Record<string, () => boolean> = {
  pexels: () => !!env('PEXELS_KEY'),
  europeana: () => !!env('EUROPEANA_KEY'),
  openverse: () => !!env('OPENVERSE_CLIENT_ID') && !!env('OPENVERSE_CLIENT_SECRET'),
}

// The museum asks apps to say who they are.
const MUSEUM = { 'AIC-User-Agent': 'Reverse Eyedropper Canvas (github.com/daniel-sousa-design/reverse-eyedropper-canvas)' }

type Search = { hex: string; name: string; term: string; page: number }
const first = (v: unknown) => String((Array.isArray(v) ? v[0] : v) ?? '')

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`source answered ${res.status}`)
  return res.json()
}

async function pexels({ hex, name, term, page }: Search) {
  const q = new URLSearchParams({ query: term || name, color: hex, per_page: '40', page: String(page) })
  const data = await getJson(`https://api.pexels.com/v1/search?${q}`, { Authorization: env('PEXELS_KEY') })
  return data.photos.map((p: any) => ({
    id: `pexels:${p.id}`, source: 'pexels', title: p.alt || 'Photo', credit: `Photo by ${p.photographer} on Pexels`,
    pageUrl: p.url, thumb: p.src.medium, full: p.src.large, w: p.width, h: p.height,
  }))
}

async function europeana({ hex, name, term, page }: Search) {
  const search = (color: boolean) => {
    const q = new URLSearchParams({
      wskey: env('EUROPEANA_KEY'), query: color ? term || '*' : `${name} ${term}`.trim(),
      qf: 'TYPE:IMAGE', media: 'true', thumbnail: 'true', rows: '40', start: String((page - 1) * 40 + 1),
    })
    if (color) q.set('colourpalette', hex)
    return getJson(`https://api.europeana.eu/record/v2/search.json?${q}`)
  }
  let data = await search(true)
  if (!data.items?.length) data = await search(false)
  return (data.items ?? []).filter((i: any) => i.edmPreview).map((i: any) => ({
    id: `europeana:${i.id}`, source: 'europeana', title: first(i.title) || 'Untitled',
    credit: [first(i.dcCreator), first(i.dataProvider)].filter((s) => s && !s.startsWith('http')).join(', '),
    pageUrl: `https://www.europeana.eu/item${i.id}`, thumb: first(i.edmPreview), full: first(i.edmPreview), w: 0, h: 0,
  }))
}

let token = { value: '', until: 0 }
async function openverse({ name, term, page }: Search) {
  if (Date.now() > token.until) {
    const res = await fetch('https://api.openverse.org/v1/auth_tokens/token/', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env('OPENVERSE_CLIENT_ID'), client_secret: env('OPENVERSE_CLIENT_SECRET') }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) throw new Error(`openverse sign-in answered ${res.status}`)
    const t = await res.json()
    token = { value: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 }
  }
  const q = new URLSearchParams({ q: `${name} ${term}`.trim(), page_size: '20', page: String(page) })
  const data = await getJson(`https://api.openverse.org/v1/images/?${q}`, { Authorization: `Bearer ${token.value}` })
  return data.results.map((r: any) => ({
    id: `openverse:${r.id}`, source: 'openverse', title: r.title || 'Untitled',
    credit: [r.creator, r.source === 'flickr' ? 'Flickr' : '', `CC ${r.license} ${r.license_version ?? ''}`.trim()].filter(Boolean).join(', '),
    pageUrl: r.foreign_landing_url, thumb: r.thumbnail, full: r.url, w: r.width ?? 0, h: r.height ?? 0,
  }))
}

const SEARCH: Record<string, (s: Search) => Promise<unknown[]>> = { pexels, europeana, openverse }

Deno.serve(async (req: Request) => {
  const url = new URL(req.url)
  const p = url.searchParams
  const origin = req.headers.get('origin') ?? ''
  // A plain <img> sends no Origin, but it does say which site it's on.
  const site = origin || (req.headers.get('referer') ?? '').split('/').slice(0, 3).join('/')
  const allowed = ORIGINS.some((o) => o.test(site))
  const headers: Record<string, string> = { Vary: 'Origin', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' }
  if (allowed && origin) headers['Access-Control-Allow-Origin'] = origin
  const reply = (body: unknown, status = 200, maxAge = 0) =>
    Response.json(body, { status, headers: { ...headers, 'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store' } })

  const image = async (address: string, extra: Record<string, string> = {}) => {
    const res = await fetch(address, { headers: extra, signal: AbortSignal.timeout(8000) })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !/^image\/(jpeg|png|gif|webp)/.test(type)) return reply({ error: 'No preview' }, 404)
    return new Response(res.body, { headers: { ...headers, 'Content-Type': type, 'Cache-Control': 'public, max-age=604800' } })
  }

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'GET') return reply({ error: 'Only GET is supported' }, 405)
  if (!allowed) return reply({ error: 'This origin is not allowed' }, 403)

  try {
    if (p.has('ready')) return reply({ ready: Object.keys(READY).filter((k) => READY[k]()) })

    const id = p.get('archive')
    if (id) {
      if (!/^[\w.@-]{1,120}$/.test(id)) return reply({ error: 'Bad identifier' }, 400)
      return image(`https://archive.org/services/img/${id}`)
    }
    const iiif = p.get('iiif')
    if (iiif) {
      if (!/^[0-9a-f-]{36}$/.test(iiif)) return reply({ error: 'Bad identifier' }, 400)
      return image(`https://www.artic.edu/iiif/2/${iiif}/full/${p.get('size') === '843' ? 843 : 400},/0/default.jpg`, MUSEUM)
    }
    const artic = p.get('artic')
    if (artic) {
      if (artic.length > 1500) return reply({ error: 'Bad search' }, 400)
      const q = JSON.parse(artic)
      q.limit = Math.min(40, Number(q.limit) || 40)
      return reply(await getJson(`https://api.artic.edu/api/v1/artworks/search?params=${encodeURIComponent(JSON.stringify(q))}`, MUSEUM), 200, 3600)
    }

    const source = p.get('source') ?? ''
    const hex = p.get('hex') ?? ''
    if (!Object.hasOwn(SEARCH, source) || !/^#[0-9A-F]{6}$/i.test(hex)) return reply({ error: 'Bad search' }, 400)
    if (!READY[source]()) return reply({ error: 'This source has no key yet' }, 503)
    const page = Math.min(20, Math.max(1, Number(p.get('page')) || 1))
    const images = await SEARCH[source]({ hex, name: (p.get('name') ?? '').slice(0, 30), term: (p.get('term') ?? '').slice(0, 80), page })
    return reply({ images }, 200, 3600)
  } catch (e) {
    console.error(e)
    return reply({ error: 'The source did not answer' }, 502)
  }
})
