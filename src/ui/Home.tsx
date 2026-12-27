import { useEffect, useRef, useState } from 'react'
import { Copy, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import { ORIGINAL_NOTE_URL, ORIGINAL_URL, REPO_URL } from '../config'
import { fit } from '../lib/geometry'
import type { Project } from '../lib/types'

function Preview({ project }: { project: Project }) {
  const list = project.items.slice(-40)
  if (!list.length) return <div className="preview"><i className="dot" style={{ background: project.picker.hex }} /></div>
  const c = fit(list, 320, 200, 18)
  return (
    <div className="preview">
      {list.map((i) => {
        const box = { left: `${((i.x * c.z + c.x) / 320) * 100}%`, top: `${((i.y * c.z + c.y) / 200) * 100}%`, width: `${((i.w * c.z) / 320) * 100}%`, height: `${((i.h * c.z) / 200) * 100}%` }
        return i.kind !== 'image' ? <b key={i.id} style={box}>{i.kind === 'pin' ? 'Pin' : 'Link'}</b> : <img key={i.id} src={i.thumb} alt="" loading="lazy" style={box} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
      })}
    </div>
  )
}

function ago(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  const f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (min < 1) return 'just now'
  if (min < 60) return f.format(-min, 'minute')
  if (min < 1440) return f.format(-Math.round(min / 60), 'hour')
  if (min < 43200) return f.format(-Math.round(min / 1440), 'day')
  return new Date(iso).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })
}

type Props = {
  projects: Project[] | null
  signedIn: boolean
  /** Projects still only in this browser while signed in. */
  strays: number
  onMoveStrays: () => void
  onNew: () => void
  onOpen: (p: Project) => void
  onRename: (p: Project, name: string) => void
  onDuplicate: (p: Project) => void
  onDelete: (p: Project) => void
  onAccount: () => void
}

export function Home(p: Props) {
  const [menu, setMenu] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const cancelled = useRef(false)
  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => !(e.target as Element).closest?.('.more') && setMenu(null)
    addEventListener('pointerdown', close)
    return () => removeEventListener('pointerdown', close)
  }, [menu])

  return (
    <main className="home">
      <header>
        <img src="./favicon.svg" width="22" height="22" alt="" />
        <strong>Reverse Eyedropper Canvas</strong>
        <button className="plain" onClick={p.onAccount}>{p.signedIn ? 'Sign out' : 'Sign in'}</button>
      </header>
      <div className="heading">
        <h1>Projects</h1>
        <p>{p.signedIn ? 'Saved to your account.' : 'Saved in this browser. Clearing its site data deletes them.'}</p>
      </div>
      {p.strays > 0 && (
        <div className="strays">
          {p.strays === 1 ? '1 project is' : `${p.strays} projects are`} only in this browser.
          <button onClick={p.onMoveStrays}>Move to your account</button>
        </div>
      )}
      <div className="grid">
        <button className="card new" onClick={p.onNew}>
          <span className="preview"><Plus size={22} strokeWidth={1.5} /></span>
          <span className="name">New project</span>
        </button>
        {p.projects === null && [0, 1].map((i) => <div key={i} className="card loading"><div className="preview" /></div>)}
        {p.projects?.map((x) => (
          <article className="card" key={x.id}>
            <button className="open" aria-label={`Open ${x.name}`} onClick={() => p.onOpen(x)}><Preview project={x} /></button>
            <div className="meta">
              {renaming === x.id ? (
                <input
                  autoFocus defaultValue={x.name} maxLength={200} aria-label="Project name" onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    cancelled.current = e.key === 'Escape'
                    if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                  }}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (!cancelled.current && name && name !== x.name) p.onRename(x, name)
                    cancelled.current = false
                    setRenaming(null)
                  }}
                />
              ) : (
                <span className="name" onDoubleClick={() => setRenaming(x.id)}>{x.name}</span>
              )}
              <small>
                {[...new Set(x.items.flatMap((i) => i.hex ?? []))].slice(-6).map((h) => <i key={h} style={{ background: h }} />)}
                {x.items.length === 1 ? '1 image' : `${x.items.length} images`}, {ago(x.updatedAt)}
              </small>
              <div className="more">
                <button className="icon" aria-label={`Options for ${x.name}`} aria-expanded={menu === x.id} onClick={() => setMenu(menu === x.id ? null : x.id)}><Ellipsis size={16} /></button>
                {menu === x.id && (
                  <div className="menu" onClick={() => setMenu(null)}>
                    <button className="opt" onClick={() => setRenaming(x.id)}><Pencil size={13} /> Rename</button>
                    <button className="opt" onClick={() => p.onDuplicate(x)}><Copy size={13} /> Duplicate</button>
                    <button className="opt" onClick={() => p.onDelete(x)}><Trash2 size={13} /> Delete</button>
                  </div>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
      <footer>
        <p>
          Based on the <a href={ORIGINAL_NOTE_URL} target="_blank" rel="noreferrer">idea</a> and{' '}
          <a href={ORIGINAL_URL} target="_blank" rel="noreferrer">Reverse Eyedropper</a> by Jake Weber.{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">Code on GitHub</a>
        </p>
        <p>Images belong to their owners and stay at their source. Uses Are.na, Flickr photos on Wikimedia Commons, Wikipedia, the Art Institute of Chicago and the Internet Archive, none of which endorse it.</p>
      </footer>
    </main>
  )
}
