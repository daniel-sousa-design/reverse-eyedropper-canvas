import { createClient, type Session } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from '../config'
import type { Camera, Project } from './types'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)

export interface ProjectStore {
  where: 'browser' | 'account'
  list(): Promise<Project[]>
  get(id: string): Promise<Project | null>
  put(p: Project): Promise<void>
  remove(id: string): Promise<void>
}

const PREFIX = 'rec:project:'
const newest = (a: Project, b: Project) => b.updatedAt.localeCompare(a.updatedAt)

export const browserStore: ProjectStore = {
  where: 'browser',
  async list() {
    const out: Project[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!
      if (!k.startsWith(PREFIX)) continue
      try {
        out.push(JSON.parse(localStorage.getItem(k)!))
      } catch {
        // One unreadable project shouldn't hide the others.
      }
    }
    return out.sort(newest)
  },
  async get(id) {
    const raw = localStorage.getItem(PREFIX + id)
    return raw ? JSON.parse(raw) : null
  },
  async put(p) {
    localStorage.setItem(PREFIX + p.id, JSON.stringify(p))
  },
  async remove(id) {
    localStorage.removeItem(PREFIX + id)
  },
}

type Row = { id: string; name: string; doc: Pick<Project, 'items' | 'picker'>; created_at: string; updated_at: string }
const fromRow = (r: Row): Project => ({ id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at, ...r.doc })

export const accountStore: ProjectStore = {
  where: 'account',
  async list() {
    const { data, error } = await supabase.from('projects').select('*').order('updated_at', { ascending: false })
    if (error) throw error
    return (data as Row[]).map(fromRow)
  },
  async get(id) {
    const { data, error } = await supabase.from('projects').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return data ? fromRow(data as Row) : null
  },
  async put(p) {
    const { error } = await supabase
      .from('projects')
      .upsert({ id: p.id, name: p.name, doc: { items: p.items, picker: p.picker }, created_at: p.createdAt, updated_at: p.updatedAt })
    if (error) throw error
  },
  async remove(id) {
    const { error } = await supabase.from('projects').delete().eq('id', id)
    if (error) throw error
  },
}

export type { Session }

export function newProject(name = 'Untitled'): Project {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(), name, createdAt: now, updatedAt: now, items: [],
    picker: { hex: '#F0862B', chips: [], words: [], sources: 'all', channels: [] },
  }
}

// The view is personal to a screen, so it stays in this browser.
export const loadCamera = (id: string): Camera | null => {
  try {
    return JSON.parse(localStorage.getItem(`rec:camera:${id}`) ?? 'null')
  } catch {
    return null
  }
}
export const saveCamera = (id: string, c: Camera) => {
  try {
    localStorage.setItem(`rec:camera:${id}`, JSON.stringify(c))
  } catch {
    // Losing the view position is harmless.
  }
}

export const loadGrid = () => localStorage.getItem('rec:grid') !== 'off'
export const saveGrid = (on: boolean) => localStorage.setItem('rec:grid', on ? 'on' : 'off')
