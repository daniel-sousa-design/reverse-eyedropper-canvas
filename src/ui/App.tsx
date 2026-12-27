import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Home } from './Home'
import { ProjectView } from './ProjectView'
import { accountStore, browserStore, newProject, supabase, type ProjectStore, type Session } from '../lib/store'
import type { Project } from '../lib/types'

const routeId = () => location.hash.match(/^#\/p\/([\w-]+)$/)?.[1] ?? null

function SignIn({ onClose }: { onClose: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="signin">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          setBusy(true)
          setError('')
          const { error } = await supabase.auth.signInWithPassword({ email: String(f.get('email')), password: String(f.get('password')) })
          setBusy(false)
          if (error) setError(error.status === 400 ? 'That email and password don’t match.' : 'Couldn’t reach the server. Try again.')
          else ref.current?.close()
        }}
      >
        <header>
          <h2 id="signin">Sign in</h2>
          <button type="button" className="icon" aria-label="Close" onClick={() => ref.current?.close()}><X size={15} /></button>
        </header>
        <p>Signing in is only for the owner of this site. Everyone else can use it without an account, with projects saved in the browser.</p>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <em role="alert">{error}</em>}
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </dialog>
  )
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [id, setId] = useState(routeId)
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [strays, setStrays] = useState<Project[]>([])
  const [open, setOpen] = useState<{ project: Project; store: ProjectStore } | null>(null)
  const [signIn, setSignIn] = useState(false)
  const [note, setNote] = useState<{ text: string; undo?: () => void; key: number } | null>(null)
  const toast = useCallback((text: string, undo?: () => void) => setNote({ text, undo, key: Date.now() }), [])
  const userId = session?.user.id
  const ready = session !== undefined
  const store = userId ? accountStore : browserStore

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session), () => setSession(null))
    const { data } = supabase.auth.onAuthStateChange((_, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    const h = () => setId(routeId())
    addEventListener('hashchange', h)
    return () => removeEventListener('hashchange', h)
  }, [])
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), note.undo ? 8000 : 5000)
    return () => clearTimeout(t)
  }, [note])

  const refresh = useCallback(async () => {
    try {
      setProjects(await store.list())
      setStrays(store.where === 'account' ? await browserStore.list() : [])
    } catch (e) {
      console.error(e)
      setProjects([])
      toast('Couldn’t load your projects. Check your connection and reload.')
    }
  }, [store, toast])

  useEffect(() => {
    if (!ready) return
    let live = true
    setOpen(null)
    if (!id) {
      refresh()
      return
    }
    ;(async () => {
      for (const s of userId ? [accountStore, browserStore] : [browserStore]) {
        const project = await s.get(id).catch(() => null)
        if (!live) return
        if (project) return setOpen({ project, store: s })
      }
      toast('That project isn’t saved here.')
      location.hash = ''
    })()
    return () => {
      live = false
    }
  }, [id, ready, userId, refresh, toast])

  const attempt = async (work: () => Promise<void>) => {
    try {
      await work()
    } catch (e) {
      console.error(e)
      toast((e as { code?: string }).code === '42501' ? 'This account isn’t allowed to save projects online.' : 'That didn’t save. Try again.')
    }
  }
  const create = (p: Project) =>
    attempt(async () => {
      await store.put(p)
      location.hash = `#/p/${p.id}`
    })
  const home = useCallback(() => {
    location.hash = ''
  }, [])

  return (
    <>
      {open && open.project.id === id ? (
        <ProjectView key={open.project.id} project={open.project} store={open.store} onHome={home} toast={toast} />
      ) : id ? null : (
        <Home
          projects={projects} signedIn={!!userId} strays={strays.length}
          onNew={() => create(newProject())}
          onOpen={(p) => (location.hash = `#/p/${p.id}`)}
          onRename={(p, name) => attempt(async () => { await store.put({ ...p, name, updatedAt: new Date().toISOString() }); await refresh() })}
          onDuplicate={(p) => attempt(async () => { await store.put({ ...newProject(`${p.name} copy`), items: p.items, picker: p.picker }); await refresh() })}
          onDelete={(p) => attempt(async () => {
            await store.remove(p.id)
            await refresh()
            toast(`Deleted “${p.name}”.`, () => attempt(async () => { await store.put(p); await refresh() }))
          })}
          onMoveStrays={() => attempt(async () => {
            for (const p of strays) {
              await accountStore.put(p)
              await browserStore.remove(p.id)
            }
            await refresh()
          })}
          onAccount={() => (userId ? supabase.auth.signOut({ scope: 'local' }) : setSignIn(true))}
        />
      )}
      {signIn && <SignIn onClose={() => setSignIn(false)} />}
      {note && (
        <div className="toast" role="status" key={note.key}>
          {note.text}
          {note.undo && <button onClick={() => { note.undo!(); setNote(null) }}>Undo</button>}
        </div>
      )}
    </>
  )
}
