import { describe, expect, it } from 'vitest'
import { limitsFrom } from '../net-limits.js'
import {
  addShell,
  bindSession,
  closeHost,
  defaultSection,
  emptySession,
  hostShellCount,
  lastPage,
  loadSession,
  markEnd,
  openHost,
  parseSession,
  pruneHosts,
  removeShell,
  saveSession,
  setSection,
  totalShellCount,
  type KitKv,
  type NetSession,
  isHostSection,
} from '../net-session.js'

const SSH = { id: 'h1', terminal: { ssh: true }, shares: [{ id: 's1' }, { id: 's2' }] }
const FILES_ONLY = { id: 'h2', terminal: { ssh: false }, shares: [{ id: 's9' }] }
const NOTHING = { id: 'h3', terminal: { ssh: false }, shares: [] }

class MemoryKv implements KitKv {
  readonly ready: boolean
  readonly data = new Map<string, string>()
  constructor(ready = true) {
    this.ready = ready
  }
  async getItem(key: string): Promise<string | null> {
    return this.data.get(key) ?? null
  }
  async setItem(key: string, value: string): Promise<void> {
    this.data.set(key, value)
  }
  async removeItem(key: string): Promise<void> {
    this.data.delete(key)
  }
}

let counter = 0
const nextId = (): string => `sh${String(++counter)}`
const limits = limitsFrom({ perHost: 3, perUser: 4, hub: null })

function two(): NetSession {
  const a = openHost(emptySession(), SSH, nextId)
  return openHost(a, FILES_ONLY, nextId)
}

describe('which page a host opens on', () => {
  it('Terminal when ssh is on, else the first share, else its settings', () => {
    expect(defaultSection(SSH)).toBe('terminal')
    expect(defaultSection(FILES_ONLY)).toBe('files')
    expect(defaultSection(NOTHING)).toBe('settings')
  })
})

describe('the open hosts', () => {
  it('opening a host adds a folder, makes it active and starts a terminal shell when ssh is on', () => {
    const s = openHost(emptySession(), SSH, nextId)
    expect(s.active).toBe('h1')
    expect(s.tabs.map((t) => t.hostId)).toEqual(['h1'])
    expect(s.tabs[0]?.shells).toHaveLength(1)
    expect(s.tabs[0]?.section).toBe('terminal')
  })

  it('opening a host twice just activates it', () => {
    const s = openHost(two(), SSH, nextId)
    expect(s.tabs).toHaveLength(2)
    expect(s.active).toBe('h1')
  })

  it('closing the active host moves to a neighbour; closing the last shows the picker', () => {
    const s = closeHost(two(), 'h2')
    expect(s.active).toBe('h1')
    expect(closeHost(s, 'h1').active).toBeNull()
    expect(closeHost(s, 'h1').tabs).toEqual([])
  })

  it('remembers the last page: the host and its section', () => {
    expect(lastPage(emptySession())).toBeNull()
    const s = setSection(two(), 'h2', 'tools')
    expect(lastPage(s)).toEqual({ hostId: 'h2', section: 'tools' })
  })

  it('forgets a host that was removed on the hub, keeping the others', () => {
    const s = pruneHosts(two(), ['h2'])
    expect(s.tabs.map((t) => t.hostId)).toEqual(['h2'])
    expect(s.active).toBe('h2')
  })
})

describe('shells', () => {
  it('adds up to the per-host limit and then refuses, by the limit it is given', () => {
    let s = openHost(emptySession(), SSH, nextId)
    for (let i = 0; i < 2; i++) {
      const next = addShell(s, 'h1', nextId, limits)
      expect(next.kind).toBe('added')
      if (next.kind === 'added') s = next.session
    }
    expect(hostShellCount(s, 'h1')).toBe(3)
    expect(addShell(s, 'h1', nextId, limits)).toEqual({ kind: 'refused', scope: 'host', max: 3 })
    // The hub said five: the same session accepts more.
    expect(addShell(s, 'h1', nextId, limitsFrom({ perHost: 5, perUser: 9, hub: null })).kind).toBe(
      'added',
    )
  })

  it('refuses a fifth shell for one person across hosts', () => {
    let s = openHost(emptySession(), SSH, nextId)
    s = openHost(s, { ...SSH, id: 'h4' }, nextId)
    for (const host of ['h1', 'h4']) {
      const r = addShell(s, host, nextId, limits)
      if (r.kind === 'added') s = r.session
    }
    expect(totalShellCount(s)).toBe(4)
    expect(addShell(s, 'h1', nextId, limits)).toEqual({ kind: 'refused', scope: 'user', max: 4 })
  })

  it('binds a session id to its shell and records how a shell ended', () => {
    const s0 = openHost(emptySession(), SSH, nextId)
    const shellId = s0.tabs[0]?.shells[0]?.id ?? ''
    const s1 = bindSession(s0, 'h1', shellId, { sessionId: 'sess', graceMs: 600000, now: 50 })
    expect(s1.tabs[0]?.shells[0]).toMatchObject({
      sessionId: 'sess',
      graceMs: 600000,
      lastSeenAt: 50,
    })
    const s2 = markEnd(s1, 'h1', shellId, 'gone')
    expect(s2.tabs[0]?.shells[0]).toMatchObject({ sessionId: null, end: 'gone' })
  })

  it('removing the active shell selects another one', () => {
    const r = addShell(openHost(emptySession(), SSH, nextId), 'h1', nextId, limits)
    if (r.kind !== 'added') throw new Error('not added')
    const tab = r.session.tabs[0]
    const active = tab?.activeShell ?? ''
    const next = removeShell(r.session, 'h1', active)
    expect(next.tabs[0]?.shells).toHaveLength(1)
    expect(next.tabs[0]?.activeShell).toBe(next.tabs[0]?.shells[0]?.id)
  })
})

describe('the session on the device', () => {
  it('survives a restart: the hosts, sections, shells and session ids come back', async () => {
    const kv = new MemoryKv()
    let s = setSection(two(), 'h2', 'files')
    const shellId = s.tabs[0]?.shells[0]?.id ?? ''
    s = bindSession(s, 'h1', shellId, { sessionId: 'sess-9', graceMs: 600000, now: 1234 })
    await saveSession(kv, s)
    const back = await loadSession(kv)
    expect(back).toEqual(s)
    expect(back.tabs[0]?.shells[0]?.sessionId).toBe('sess-9')
    expect(back.active).toBe('h2')
  })

  it('a store that is not ready, empty or broken yields an empty session, never a throw', async () => {
    expect(await loadSession(new MemoryKv(false))).toEqual(emptySession())
    expect(await loadSession(new MemoryKv())).toEqual(emptySession())
    const bad = new MemoryKv()
    bad.data.set('session.v1', '{not json')
    expect(await loadSession(bad)).toEqual(emptySession())
    expect(parseSession('{"version":99}')).toEqual(emptySession())
  })

  it('does not write while the store is not ready', async () => {
    const kv = new MemoryKv(false)
    await saveSession(kv, two())
    expect(kv.data.size).toBe(0)
  })
})

describe('with no known limit', () => {
  it('adds shells without a client-side cap: the hub refuses', () => {
    let s = openHost(emptySession(), SSH, nextId)
    for (let i = 0; i < 6; i++) {
      const r = addShell(s, 'h1', nextId, limitsFrom(null))
      if (r.kind !== 'added') throw new Error('refused without a known limit')
      s = r.session
    }
    expect(s.tabs[0]?.shells.length).toBe(7)
  })
})

describe('isHostSection', () => {
  it('accepts the four sections and nothing else', () => {
    expect(['terminal', 'files', 'tools', 'settings'].every(isHostSection)).toBe(true)
    expect(isHostSection('home')).toBe(false)
  })
})
