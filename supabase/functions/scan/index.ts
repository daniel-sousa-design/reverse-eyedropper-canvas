// Reads one public list or picture on Brand New each time it is called, which the
// database does twice a minute. It keeps the link, the title and color measurements.
// It follows robots.txt, never signs in, and stops for days when the site says no.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { colorsOf, forbidden, hasNext, readList } from './read.ts'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const get = (url: string) => fetch(url, { headers: { 'User-Agent': 'ReverseEyedropperCanvas/1.0' }, signal: AbortSignal.timeout(15000) })

async function call(name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`${name}: ${error.message}`)
  return data
}

async function work(job: any): Promise<string> {
  if (job.kind === 'page') {
    const robots = await get(new URL('/robots.txt', job.url).href)
    if (robots.status !== 404 && (!robots.ok || forbidden(await robots.text(), job.url))) {
      await call('scan_pause', { p_hours: 168, p_note: 'robots.txt keeps us out, or did not answer' })
      return 'kept out'
    }
  }
  const res = await get(job.url)
  if ([401, 403, 429, 503].includes(res.status)) {
    await call('scan_pause', { p_hours: 72, p_note: `${res.status} from ${job.url}` })
    return `paused after ${res.status}`
  }
  if (job.kind === 'page') {
    const html = res.ok ? await res.text() : ''
    const next = `${job.url.replace(/\/page\/\d+$/, '')}/page/${job.n + 1}`
    const items = readList(html)
    await call('scan_save_page', { p_id: job.id, p_items: items, p_next: items.length && hasNext(html, next) ? next : null })
    return `list ${res.status}, ${items.length} posts`
  }
  if (!res.ok) return `picture ${res.status}`
  if (Number(res.headers.get('content-length')) > 6e6) return 'picture too large'
  const colors = colorsOf(new Uint8Array(await res.arrayBuffer()))
  await call('scan_save_picture', { p_id: job.id, p_colors: colors })
  return `picture, ${colors.length / 4} colors`
}

Deno.serve(async (req: Request) => {
  let job
  try {
    job = await call('scan_claim', { p_secret: req.headers.get('x-scan-secret') ?? '' })
  } catch {
    return Response.json({ error: 'Not allowed' }, { status: 403 })
  }
  if (!job) return Response.json({ done: 'nothing to do now' })
  try {
    return Response.json({ done: await work(job) })
  } catch (e) {
    console.error(job.url, e)
    return Response.json({ error: String(e) }, { status: 500 })
  }
})
